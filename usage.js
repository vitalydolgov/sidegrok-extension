// Weekly pool percent for the bottom strip. fetchUsageFrame reads it.
// Proto3 omits zero, so a period with no percent is 0, not unknown.
// Credits left is config field 12, prepaidBalance, a Cent whose field 1 is USD cents.
// Those credits are spent only after the included pool reaches 100%, so the
// dollar amount stays hidden until then, and while the balance is zero.

var mountUsage;
var unmountUsage;

(function () {
  const INTERVAL_MS = 5 * 60 * 1000;

  let readout = null;
  let meter = null;
  let usedFill = null;
  let hint = null;
  let hintUsed = null;
  let hintReset = null;
  let creditsEl = null;
  let mounted = false;
  let timer = 0;
  let requestId = 0;
  let activeId = 0;
  let currentAbort = null;
  let hasPercent = false;
  // Set once a request finishes, so a miss does not flash the dots on later retries.
  let settled = false;
  let motionStyle = null;
  let loading = null;

  function parseUsagePercent(bytes) {
    if (!bytes || bytes.length === 0) {
      return null;
    }

    function readVarint(buffer, offset) {
      let value = 0;
      let factor = 1;
      for (let count = 0; count < 5; count += 1) {
        if (offset >= buffer.length) {
          return null;
        }
        const byte = buffer[offset];
        offset += 1;
        value += (byte & 0x7f) * factor;
        if ((byte & 0x80) === 0) {
          return { value: value, offset: offset };
        }
        factor *= 128;
      }
      return null;
    }

    // int64 varint. A balance fits in a safe integer; a wider one is unreadable.
    function readSignedVarint(buffer, offset) {
      let value = 0n;
      for (let count = 0; count < 10; count += 1) {
        if (offset >= buffer.length) {
          return null;
        }
        const byte = buffer[offset];
        offset += 1;
        value |= BigInt(byte & 0x7f) << BigInt(7 * count);
        if ((byte & 0x80) === 0) {
          if (value >= 1n << 63n) {
            value -= 1n << 64n;
          }
          const number = Number(value);
          if (!Number.isSafeInteger(number)) {
            return null;
          }
          return { value: number, offset: offset };
        }
      }
      return null;
    }

    // Cent: field 1 is the value. An empty message is the omitted zero.
    function centFrom(bytes) {
      if (!bytes || bytes.length === 0) {
        return 0;
      }
      let offset = 0;
      let saw = false;
      let value = 0;
      while (offset < bytes.length) {
        const tag = readVarint(bytes, offset);
        if (!tag || tag.value === 0) {
          return null;
        }
        const number = Math.floor(tag.value / 8);
        const wire = tag.value & 7;
        offset = tag.offset;
        if (wire === 0) {
          const parsed = readSignedVarint(bytes, offset);
          if (!parsed) {
            return null;
          }
          if (number === 1) {
            saw = true;
            value = parsed.value;
          }
          offset = parsed.offset;
          continue;
        }
        if (wire === 1) {
          if (offset + 8 > bytes.length) {
            return null;
          }
          offset += 8;
          continue;
        }
        if (wire === 5) {
          if (offset + 4 > bytes.length) {
            return null;
          }
          offset += 4;
          continue;
        }
        if (wire !== 2) {
          return null;
        }
        const length = readVarint(bytes, offset);
        if (!length) {
          return null;
        }
        offset = length.offset + length.value;
        if (offset > bytes.length) {
          return null;
        }
      }
      return saw ? value : 0;
    }

    function skipVarint(buffer, offset) {
      for (let count = 0; count < 10; count += 1) {
        if (offset >= buffer.length) {
          return -1;
        }
        const byte = buffer[offset];
        offset += 1;
        if ((byte & 0x80) === 0) {
          return offset;
        }
      }
      return -1;
    }

    function float32(buffer, offset) {
      return new DataView(buffer.buffer, buffer.byteOffset + offset, 4).getFloat32(0, true);
    }

    function walk(buffer) {
      const fields = [];
      let offset = 0;
      while (offset < buffer.length) {
        const tag = readVarint(buffer, offset);
        if (!tag || tag.value === 0) {
          return null;
        }
        const number = Math.floor(tag.value / 8);
        const wire = tag.value & 7;
        if (number === 0) {
          return null;
        }
        offset = tag.offset;
        if (wire === 0) {
          offset = skipVarint(buffer, offset);
          if (offset < 0) {
            return null;
          }
          continue;
        }
        if (wire === 1) {
          if (offset + 8 > buffer.length) {
            return null;
          }
          offset += 8;
          continue;
        }
        if (wire === 5) {
          if (offset + 4 > buffer.length) {
            return null;
          }
          fields.push({ number: number, wire: wire, float: float32(buffer, offset) });
          offset += 4;
          continue;
        }
        if (wire !== 2) {
          return null;
        }
        const length = readVarint(buffer, offset);
        if (!length) {
          return null;
        }
        const end = length.offset + length.value;
        if (end > buffer.length) {
          return null;
        }
        fields.push({
          number: number,
          wire: wire,
          bytes: buffer.subarray(length.offset, end),
        });
        offset = end;
      }
      return fields;
    }

    function trailerFailed(buffer) {
      let text = "";
      for (let index = 0; index < buffer.length; index += 1) {
        text += String.fromCharCode(buffer[index]);
      }
      const pattern = /(?:^|\r?\n)grpc-status\s*:\s*(-?\d+)/gi;
      let match = pattern.exec(text);
      while (match) {
        if (Number(match[1]) !== 0) {
          return true;
        }
        match = pattern.exec(text);
      }
      return false;
    }

    // A frame is one flag byte and a 4-byte big-endian length. Anything else
    // is the raw protobuf message, which this endpoint also returns.
    function splitFrames(buffer) {
      if (buffer.length < 5) {
        return null;
      }
      const frames = [];
      let offset = 0;
      while (offset < buffer.length) {
        if (offset + 5 > buffer.length) {
          return null;
        }
        const flag = buffer[offset];
        if ((flag & 0x7e) !== 0) {
          return null;
        }
        const length =
          buffer[offset + 1] * 16777216 +
          buffer[offset + 2] * 65536 +
          buffer[offset + 3] * 256 +
          buffer[offset + 4];
        const start = offset + 5;
        const end = start + length;
        if (end > buffer.length) {
          return null;
        }
        frames.push({ flag: flag, bytes: buffer.subarray(start, end) });
        offset = end;
      }
      return frames.length ? frames : null;
    }

    function payloadFromFrames(frames) {
      const parts = [];
      let size = 0;
      for (let index = 0; index < frames.length; index += 1) {
        const frame = frames[index];
        // Bit 0 marks a compressed frame. This response is uncompressed.
        if ((frame.flag & 0x01) !== 0) {
          return null;
        }
        // A trailer frame has the high bit set.
        if ((frame.flag & 0x80) !== 0) {
          if (trailerFailed(frame.bytes)) {
            return null;
          }
          continue;
        }
        parts.push(frame.bytes);
        size += frame.bytes.length;
      }
      if (size === 0) {
        return null;
      }
      if (parts.length === 1) {
        return parts[0];
      }
      const out = new Uint8Array(size);
      let write = 0;
      for (let index = 0; index < parts.length; index += 1) {
        out.set(parts[index], write);
        write += parts[index].length;
      }
      return out;
    }

    // google.protobuf.Timestamp: field 1 is unix seconds.
    function timestampMillis(bytes) {
      if (!bytes) {
        return null;
      }
      let offset = 0;
      while (offset < bytes.length) {
        const tag = readVarint(bytes, offset);
        if (!tag || tag.value === 0) {
          return null;
        }
        const number = Math.floor(tag.value / 8);
        const wire = tag.value & 7;
        offset = tag.offset;
        if (wire === 0) {
          const value = readVarint(bytes, offset);
          if (!value) {
            return null;
          }
          if (number === 1 && Number.isFinite(value.value)) {
            return value.value * 1000;
          }
          offset = value.offset;
          continue;
        }
        if (wire === 1) {
          offset += 8;
          continue;
        }
        if (wire === 5) {
          offset += 4;
          continue;
        }
        if (wire !== 2) {
          return null;
        }
        const length = readVarint(bytes, offset);
        if (!length) {
          return null;
        }
        offset = length.offset + length.value;
      }
      return null;
    }

    function messageField(bytes, wanted) {
      let offset = 0;
      while (offset < bytes.length) {
        const tag = readVarint(bytes, offset);
        if (!tag || tag.value === 0) {
          return null;
        }
        const number = Math.floor(tag.value / 8);
        const wire = tag.value & 7;
        offset = tag.offset;
        if (wire === 0) {
          const value = readVarint(bytes, offset);
          if (!value) {
            return null;
          }
          offset = value.offset;
          continue;
        }
        if (wire === 1) {
          offset += 8;
          continue;
        }
        if (wire === 5) {
          offset += 4;
          continue;
        }
        if (wire !== 2) {
          return null;
        }
        const length = readVarint(bytes, offset);
        if (!length) {
          return null;
        }
        const end = length.offset + length.value;
        if (end > bytes.length) {
          return null;
        }
        if (number === wanted) {
          return bytes.subarray(length.offset, end);
        }
        offset = end;
      }
      return null;
    }

    function percentFrom(fields) {
      let sawPercent = false;
      let percent = 0;
      let period = false;
      let resetBytes = null;
      let periodBytes = null;
      // A missing balance is the proto3 zero, same as a missing percent.
      let creditsCents = 0;
      for (let index = 0; index < fields.length; index += 1) {
        const field = fields[index];
        if (field.number === 1 && field.wire === 5) {
          sawPercent = true;
          percent = field.float;
        }
        if (field.number === 5 && field.wire === 2) {
          period = true;
          resetBytes = field.bytes;
        }
        if (field.number === 8 && field.wire === 2) {
          period = true;
          periodBytes = field.bytes;
        }
        if (field.number === 4 && field.wire === 2) {
          period = true;
        }
        if (field.number === 12 && field.wire === 2) {
          creditsCents = centFrom(field.bytes);
        }
      }
      // Field 5 is the reset time. Field 8 is the period, and its field 3 is the end.
      let resetAt = timestampMillis(resetBytes);
      if (resetAt == null && periodBytes) {
        resetAt = timestampMillis(messageField(periodBytes, 3));
      }
      if (sawPercent) {
        return {
          percent: Number.isFinite(percent) ? percent : null,
          resetAt: resetAt,
          creditsCents: creditsCents,
        };
      }
      // Proto3 omits a zero percent. The period still means the pool is known.
      if (period) {
        return { percent: 0, resetAt: resetAt, creditsCents: creditsCents };
      }
      return { percent: null, resetAt: null, creditsCents: null };
    }

    let payload = bytes;
    const frames = splitFrames(bytes);
    if (frames) {
      payload = payloadFromFrames(frames);
      if (!payload) {
        return null;
      }
    }
    const outer = walk(payload);
    if (!outer) {
      return null;
    }
    let config = null;
    for (let index = 0; index < outer.length; index += 1) {
      const field = outer[index];
      if (field.number === 1 && field.wire === 2) {
        config = field.bytes;
      }
    }
    if (!config) {
      return percentFrom(outer);
    }
    const inner = walk(config);
    if (!inner) {
      return null;
    }
    return percentFrom(inner);
  }

  function decodeBase64(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  function usageDots() {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "usage-dots");
    svg.setAttribute("viewBox", "0 0 18 8");
    svg.setAttribute("width", "18");
    svg.setAttribute("height", "8");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "currentColor");
    // Block, so the dots sit with the picker text instead of on the baseline.
    svg.style.display = "block";
    svg.style.flex = "0 0 auto";
    for (let index = 0; index < 3; index += 1) {
      const dot = document.createElementNS(ns, "circle");
      dot.setAttribute("cx", String(3 + index * 6));
      dot.setAttribute("cy", "4");
      dot.setAttribute("r", "1.5");
      svg.appendChild(dot);
    }
    return svg;
  }

  function clearLoading() {
    if (loading) {
      loading.remove();
      loading = null;
    }
  }

  function showLoading() {
    if (!readout || hasPercent || settled || loading) {
      return;
    }
    if (meter) {
      meter.style.display = "none";
    }
    if (creditsEl) {
      creditsEl.hidden = true;
      creditsEl.style.display = "none";
    }
    if (hint) {
      hint.hidden = true;
    }
    loading = usageDots();
    readout.insertBefore(loading, meter || null);
    readout.style.display = "flex";
    readout.hidden = false;
    readout.setAttribute("aria-label", "Loading weekly usage");
  }

  function mountUsageMotion(shadow) {
    const existing = shadow.querySelector("style.usage-motion");
    if (existing) {
      motionStyle = existing;
      return;
    }
    const style = document.createElement("style");
    style.className = "usage-motion";
    style.textContent = [
      ".usage svg.usage-dots circle {",
      "  fill: currentColor;",
      "  opacity: 0.25;",
      "  animation: usage-dot 1.2s infinite ease-in-out;",
      "}",
      ".usage svg.usage-dots circle:nth-child(2) { animation-delay: 0.2s; }",
      ".usage svg.usage-dots circle:nth-child(3) { animation-delay: 0.4s; }",
      "@keyframes usage-dot {",
      "  0%, 80%, 100% { opacity: 0.25; }",
      "  40% { opacity: 1; }",
      "}",
      "@media (prefers-reduced-motion: reduce) {",
      "  .usage svg.usage-dots circle { animation: none; opacity: 1; }",
      "}",
      ".usage { position: relative; }",
      ".usage .hint {",
      "  position: absolute;",
      "  z-index: 1;",
      "  right: 0;",
      "  bottom: calc(100% + 8px);",
      "  display: none;",
      "  flex-direction: column;",
      "  gap: 2px;",
      "  padding: 6px 8px;",
      "  background: var(--background);",
      "  color: var(--text);",
      "  border: 1px solid var(--border);",
      "  border-radius: 8px;",
      "  white-space: nowrap;",
      "  pointer-events: none;",
      "  font: 12px/1.3 -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif;",
      "}",
      ".usage:hover .hint, .usage:focus-visible .hint { display: flex; }",
      ".usage .hint[hidden] { display: none !important; }",
      ".usage-bar {",
      "  display: block;",
      "  width: 39px;",
      "  height: 6px;",
      "  border-radius: 999px;",
      "  overflow: hidden;",
      "  flex: 0 0 auto;",
      "  background: color-mix(in srgb, var(--background) 80%, var(--text));",
      "}",
      ".usage-bar .usage-fill {",
      "  display: block;",
      "  height: 100%;",
      "  width: 0;",
      "  background: var(--text);",
      "}",
      ".usage .credits {",
      "  flex: 0 0 auto;",
      "  font-variant-numeric: tabular-nums;",
      "}",
      ".usage .credits[hidden] { display: none !important; }",
    ].join("\n");
    shadow.appendChild(style);
    motionStyle = style;
  }

  function paintBar(percent) {
    if (!usedFill) {
      return;
    }
    usedFill.style.width = percent + "%";
  }

  function calendarDaysUntil(resetAt) {
    const now = new Date(Date.now());
    const reset = new Date(resetAt);
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const resetDay = Date.UTC(reset.getFullYear(), reset.getMonth(), reset.getDate());
    return Math.round((resetDay - today) / 86400000);
  }

  function resetLine(resetAt) {
    if (typeof resetAt !== "number" || !Number.isFinite(resetAt)) {
      return "";
    }
    // Local calendar days. A reset later today is today, not 1 day.
    const days = calendarDaysUntil(resetAt);
    if (days < 0) {
      return "";
    }
    if (days === 0) {
      return "Resets today";
    }
    if (days === 1) {
      return "Resets in 1 day";
    }
    return "Resets in " + days + " days";
  }

  // grok.com formats this balance as USD with two fraction digits.
  function creditsText(cents) {
    if (typeof cents !== "number" || !Number.isFinite(cents)) {
      return "";
    }
    return "$" + (Math.max(0, cents) / 100).toFixed(2);
  }

  // Bought credits start being drawn only once the included pool is exhausted.
  function spendingCredits(percent, creditsCents) {
    if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 100) {
      return false;
    }
    // A zero balance is still worth showing: the pool is gone and nothing is left.
    if (typeof creditsCents !== "number" || !Number.isFinite(creditsCents) || creditsCents < 0) {
      return false;
    }
    return true;
  }

  function showPercent(percent, resetAt, creditsCents) {
    if (!readout) {
      return;
    }
    if (typeof percent !== "number" || !Number.isFinite(percent)) {
      hasPercent = false;
      settled = true;
      clearLoading();
      if (hint) {
        hint.hidden = true;
      }
      if (hintUsed) {
        hintUsed.textContent = "";
      }
      if (hintReset) {
        hintReset.textContent = "";
      }
      if (creditsEl) {
        creditsEl.textContent = "";
        creditsEl.hidden = true;
        creditsEl.style.display = "none";
      }
      if (meter) {
        meter.style.display = "none";
      }
      readout.hidden = true;
      // display:flex overrides the hidden attribute, so a hidden readout is display:none.
      readout.style.display = "none";
      readout.removeAttribute("aria-label");
      return;
    }
    hasPercent = true;
    settled = true;
    clearLoading();
    if (meter) {
      meter.style.display = "block";
    }
    const clamped = Math.min(100, Math.max(0, percent));
    // Math.round is half up once the value is clamped to 0..100.
    const whole = Math.round(clamped);
    const used = whole + "% used";
    const reset = resetLine(resetAt);
    const money = spendingCredits(percent, creditsCents) ? creditsText(creditsCents) : "";
    if (hintUsed) {
      hintUsed.textContent = used;
    }
    if (hintReset) {
      hintReset.textContent = reset;
      hintReset.hidden = !reset;
    }
    if (hint) {
      hint.hidden = false;
    }
    if (creditsEl) {
      creditsEl.textContent = money;
      creditsEl.hidden = !money;
      creditsEl.style.display = money ? "block" : "none";
    }
    paintBar(clamped);
    readout.style.display = "flex";
    readout.hidden = false;
    const label = [used];
    if (reset) {
      // The hint is its own line, so it stays capitalized. The name is one sentence.
      label.push(reset.charAt(0).toLowerCase() + reset.slice(1));
    }
    readout.setAttribute("aria-label", label.join(", "));
  }

  function requestUsage() {
    if (!mounted || typeof fetchUsageFrame !== "function") {
      return;
    }
    if (currentAbort) {
      currentAbort();
      currentAbort = null;
    }
    requestId += 1;
    const id = requestId;
    activeId = id;
    const request = fetchUsageFrame();
    currentAbort = request.abort;
    // A refresh keeps the bar already on screen. The ellipsis is only
    // while that readout is still empty.
    showLoading();
    request.promise.then(function (body) {
      if (currentAbort === request.abort) {
        currentAbort = null;
      }
      if (!mounted || activeId !== id) {
        return;
      }
      let parsed = null;
      if (typeof body === "string" && body) {
        try {
          parsed = parseUsagePercent(decodeBase64(body));
        } catch (error) {
          parsed = null;
        }
      }
      if (!parsed) {
        showPercent(null);
        return;
      }
      showPercent(parsed.percent, parsed.resetAt, parsed.creditsCents);
    });
  }

  mountUsage = function (shadow) {
    const bar = shadow && shadow.querySelector(".bar");
    if (!bar) {
      return;
    }
    if (mounted) {
      unmountUsage();
    }
    mountUsageMotion(shadow);
    const node = document.createElement("span");
    node.className = "usage";
    node.setAttribute("role", "img");
    node.tabIndex = 0;
    node.hidden = true;
    node.style.display = "none";
    node.style.marginLeft = "auto";
    node.style.flex = "0 0 auto";
    node.style.alignItems = "center";
    node.style.padding = "8px 2px";
    node.style.color = "var(--muted-text)";
    node.style.font = "inherit";
    node.style.whiteSpace = "nowrap";
    node.style.gap = "6px";
    const credits = document.createElement("span");
    credits.className = "credits";
    credits.hidden = true;
    credits.style.display = "none";
    const track = document.createElement("span");
    track.className = "usage-bar";
    track.setAttribute("aria-hidden", "true");
    const fill = document.createElement("span");
    fill.className = "usage-fill";
    track.appendChild(fill);
    const tip = document.createElement("span");
    tip.className = "hint";
    tip.hidden = true;
    const used = document.createElement("span");
    const reset = document.createElement("span");
    tip.appendChild(used);
    tip.appendChild(reset);
    node.appendChild(credits);
    node.appendChild(track);
    node.appendChild(tip);
    bar.appendChild(node);
    readout = node;
    meter = track;
    usedFill = fill;
    hint = tip;
    hintUsed = used;
    hintReset = reset;
    creditsEl = credits;
    mounted = true;
    requestUsage();
    timer = setInterval(requestUsage, INTERVAL_MS);
  };

  unmountUsage = function () {
    mounted = false;
    activeId = 0;
    hasPercent = false;
    settled = false;
    loading = null;
    meter = null;
    if (timer) {
      clearInterval(timer);
      timer = 0;
    }
    if (readout) {
      readout.remove();
      readout = null;
    }
    usedFill = null;
    hint = null;
    hintUsed = null;
    hintReset = null;
    creditsEl = null;
    if (motionStyle) {
      motionStyle.remove();
      motionStyle = null;
    }
    if (currentAbort) {
      currentAbort();
      currentAbort = null;
    }
  };
})();
