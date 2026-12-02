import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { configFromEnv } from '../src/config.js'

const REQUIRED = { ROWBOAT_DATABASE_ID: 'db_test', ROWBOAT_URL: 'https://rowboat.test' }
const KEYS = ['NODE_ENV', 'BETTER_AUTH_SECRET', 'FRONTEND_URL', 'ROWBOAT_DATABASE_ID', 'ROWBOAT_URL', 'RELAY_INFERENCE', 'BIND_HOST', 'EMAIL_SIGNIN_ISSUER']
let saved: Record<string, string | undefined>

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  for (const k of KEYS) delete process.env[k]
  Object.assign(process.env, REQUIRED)
})
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

describe('configFromEnv', () => {
  it('refuses production without BETTER_AUTH_SECRET', () => {
    process.env.NODE_ENV = 'production'
    expect(() => configFromEnv()).toThrow(/BETTER_AUTH_SECRET/)
  })

  it('keeps the placeholder secret outside production and trusts the dev origin', () => {
    const config = configFromEnv()
    expect(config.authSecret).toBe('dev-secret-change-me')
    expect(config.trustedOrigins).toContain('http://localhost:5120')
  })

  it('drops the dev origin and keeps the real origins in production', () => {
    process.env.NODE_ENV = 'production'
    process.env.BETTER_AUTH_SECRET = 'a-real-secret'
    const config = configFromEnv()
    expect(config.authSecret).toBe('a-real-secret')
    expect(config.trustedOrigins).not.toContain('http://localhost:5120')
    expect(config.trustedOrigins).toContain('https://jscad.rkroll.com')
    expect(config.trustedOrigins).toContain('https://appleid.apple.com')
  })

  it('binds loopback unless BIND_HOST says otherwise', () => {
    expect(configFromEnv().host).toBe('127.0.0.1')
    process.env.BIND_HOST = '::'
    expect(configFromEnv().host).toBe('::')
  })

  it('enables email sign-in only when EMAIL_SIGNIN_ISSUER is set', () => {
    expect(configFromEnv().emailSignIn).toBeUndefined()
    process.env.EMAIL_SIGNIN_ISSUER = 'https://auth.rkroll.com'
    const { emailSignIn } = configFromEnv()
    expect(emailSignIn?.issuer).toBe('https://auth.rkroll.com')
    expect(emailSignIn?.clientName).toBe('JSCAD')
    expect(emailSignIn?.isAllowed('a@b.c')).toBe(true)
  })

  it('defaults the inference file to jscad-inference.json', () => {
    expect(configFromEnv().relayInferencePath).toBe('/etc/jscad-relay/jscad-inference.json')
  })

  it('reads the inference file from RELAY_INFERENCE', () => {
    process.env.RELAY_INFERENCE = '/x/jscad-inference.json'
    expect(configFromEnv().relayInferencePath).toBe('/x/jscad-inference.json')
  })
})
