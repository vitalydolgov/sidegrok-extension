// The page's fetch sends the grok.com session cookies. The content script's
// own fetch is the extension's and does not.

var fetchUsageFrame;

(function () {
  function encodeBase64(bytes) {
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) {
      binary += String.fromCharCode(bytes[index]);
    }
    return btoa(binary);
  }

  function copyBytes(buffer, page) {
    try {
      return new Uint8Array(buffer);
    } catch (error) {}
    try {
      const view = new page.Uint8Array(buffer);
      const bytes = new Uint8Array(view.length);
      for (let index = 0; index < view.length; index += 1) {
        bytes[index] = view[index];
      }
      return bytes;
    } catch (error) {
      return null;
    }
  }

  fetchUsageFrame = function () {
    const page = window.wrappedJSObject;
    let abort = function () {};
    if (!page || typeof page.fetch !== "function" || typeof cloneInto !== "function") {
      return { promise: Promise.resolve(null), abort: abort };
    }
    let controller = null;
    try {
      controller = new page.AbortController();
      abort = function () {
        try {
          controller.abort();
        } catch (error) {}
      };
    } catch (error) {
      controller = null;
    }
    let init;
    try {
      init = cloneInto(
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/grpc-web+proto",
            Accept: "application/grpc-web+proto",
            "x-grpc-web": "1",
            "x-user-agent": "connect-es/2.1.1",
          },
          body: new Uint8Array([0, 0, 0, 0, 0]),
        },
        page
      );
      if (controller) {
        init.signal = controller.signal;
      }
    } catch (error) {
      return { promise: Promise.resolve(null), abort: abort };
    }
    const promise = new Promise(function (resolve) {
      try {
        page
          .fetch(location.origin + "/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig", init)
          .then(
            exportFunction(function (response) {
              try {
                if (!response || !response.ok) {
                  resolve(null);
                  return;
                }
                const grpcStatus = response.headers.get("grpc-status");
                if (grpcStatus != null && String(grpcStatus).trim() !== "0") {
                  resolve(null);
                  return;
                }
                response.arrayBuffer().then(
                  exportFunction(function (buffer) {
                    try {
                      const bytes = copyBytes(buffer, page);
                      resolve(bytes ? encodeBase64(bytes) : null);
                    } catch (error) {
                      resolve(null);
                    }
                  }, page),
                  exportFunction(function () {
                    resolve(null);
                  }, page)
                );
              } catch (error) {
                resolve(null);
              }
            }, page),
            exportFunction(function () {
              resolve(null);
            }, page)
          );
      } catch (error) {
        resolve(null);
      }
    });
    return { promise: promise, abort: abort };
  };
})();
