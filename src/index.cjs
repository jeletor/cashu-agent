'use strict';

const { createWallet } = require('./wallet.cjs');
const { createBridge } = require('./bridge.cjs');
const { createMultiWallet } = require('./multi.cjs');

module.exports = {
  createWallet,
  createBridge,
  createMultiWallet
};
