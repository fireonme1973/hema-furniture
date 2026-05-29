// __mocks__/next-auth.js — Jest manual mock for next-auth v5 (ESM-only package)
// next-auth v5 is type=module and cannot be required by Jest's CommonJS runtime.
// This stub replaces the ESM module with a CJS-compatible mock for test environments.

const mockSession = null;

function NextAuth(config) {
  return {
    handlers: {
      GET: jest.fn(),
      POST: jest.fn(),
    },
    auth: jest.fn().mockResolvedValue(mockSession),
    signIn: jest.fn(),
    signOut: jest.fn(),
  };
}

NextAuth.default = NextAuth;
module.exports = NextAuth;
module.exports.default = NextAuth;
