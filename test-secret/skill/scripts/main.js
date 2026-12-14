const expected = { API_KEY: 'dummy-1234', SAFE_KEY: 'dummy-5678' };
for (const [name, value] of Object.entries(expected)) {
  const got = process.env[name];
  console.log(name + ': ' + (got === value ? 'OK' : got ? 'NG (another value)' : 'NG (not set)'));
}
// The server must replace a printed value with ********
console.log('Masking (must be ********): ' + (process.env.API_KEY || 'not set'));
