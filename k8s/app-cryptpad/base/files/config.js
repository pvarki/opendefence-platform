const imageConfig = require('/cryptpad/config/config.js');

module.exports = {
  ...imageConfig,
  maxUploadSize: 250 * 1024 * 1024,
};
