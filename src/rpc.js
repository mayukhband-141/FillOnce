/* FillOnce - tiny message helper for popup and options pages. */
window.rpc = function (type, payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(Object.assign({ af: true, type: type }, payload || {}), (r) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (!r || r.ok === false) return reject(new Error((r && r.error) || 'Request failed'));
      resolve(r);
    });
  });
};
