'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanNpmEnv } = require('../tools/autopsy');

test('cleanNpmEnv removes npm_ variables and keeps the rest', () => {
  const env = {
    PATH: '/usr/bin',
    HOME: '/home/z',
    npm_config_allow_scripts: 'true',
    npm_config_local_prefix: '/somewhere',
    npm_lifecycle_event: 'start',
    NPM_CONFIG_CACHE: '/cache',
    NPM_COMMAND: 'exec',
    NODE_ENV: 'test',
  };
  assert.deepEqual(cleanNpmEnv(env), { PATH: '/usr/bin', HOME: '/home/z', NODE_ENV: 'test' });
});

test('cleanNpmEnv does not change its input', () => {
  const env = { PATH: 'p', npm_config_local_prefix: '/x' };
  const copy = { ...env };
  const result = cleanNpmEnv(env);
  assert.notEqual(result, env);
  assert.deepEqual(env, copy);
});
