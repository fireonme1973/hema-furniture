// canvas-stub.js — empty shim for jsdom's optional canvas dependency.
// jsdom (bundled inside isomorphic-dompurify) tries to require('canvas')
// for HTMLCanvasElement support. We don't need canvas on the server.
// jsdom gracefully handles an empty export (checks createCanvas before using it).
module.exports = {};
