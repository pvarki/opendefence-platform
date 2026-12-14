const imageConfig = require('/cryptpad/config/config.js');
const GiB = 1024 ** 3;

module.exports = {
  ...imageConfig,
  defaultStorageLimit: 10 * GiB,
  maxUploadSize: GiB, // CryptPad measures the encrypted file, including metadata.
};
