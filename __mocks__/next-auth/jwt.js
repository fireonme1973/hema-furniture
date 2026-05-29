module.exports = {
  getToken: jest.fn().mockResolvedValue(null),
  encode: jest.fn().mockResolvedValue('mock-token'),
  decode: jest.fn().mockResolvedValue(null),
};
