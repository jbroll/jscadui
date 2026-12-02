import type { EmailSignInConfig, OAuthProviderConfig } from '@jbroll/rowboat-auth-betterauth';

export interface ServerConfig {
  port: number;
  /** Listen address; `::` binds every interface. */
  host: string;
  dbPath: string;
  frontendUrl: string;
  authSecret: string;
  trustedOrigins: string[];
  providers: OAuthProviderConfig[];
  /** Set only when EMAIL_SIGNIN_ISSUER is; turns on "Sign in with email" through that issuer. */
  emailSignIn?: EmailSignInConfig;
  /** The provisioned rowboat `databaseId` — the audience every data-plane JWT is bound to. */
  rowboatDatabaseId: string;
  /** Origin of the hosted rowboat that serves this tenant's data plane and group API. */
  rowboatUrl: string;
  /** Path to the relay provider allowlist file; unrelated to rowboat. */
  relayAllowlistPath: string;
  /** Path to the jscad-web inference options file; missing means no free options. */
  relayInferencePath: string;
}

export function configFromEnv(): ServerConfig {
  const isProd = process.env.NODE_ENV === 'production';
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5120';

  const providers: OAuthProviderConfig[] = [
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? [
          {
            name: 'google',
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
            scopes: ['openid', 'email'],
            options: { prompt: 'select_account', disableDefaultScopes: true },
          },
        ]
      : []),
    ...(process.env.APPLE_CLIENT_ID && process.env.APPLE_CLIENT_SECRET
      ? [
          {
            name: 'apple',
            clientId: process.env.APPLE_CLIENT_ID,
            clientSecret: process.env.APPLE_CLIENT_SECRET,
            scopes: ['name', 'email'],
          },
        ]
      : []),
  ];

  // No default: an unset id would mint tokens with an audience rowboat rejects, surfacing only as
  // a blanket 401 on every sync. Fail at boot instead. Lives here, not in createServer, so tests
  // that build their own ServerConfig stay independent of the process environment.
  const rowboatDatabaseId = process.env.ROWBOAT_DATABASE_ID;
  if (!rowboatDatabaseId) {
    throw new Error('ROWBOAT_DATABASE_ID is required (see rowboat-tenant.<env>.json)');
  }

  const rowboatUrl = process.env.ROWBOAT_URL;
  if (!rowboatUrl) {
    throw new Error(
      'ROWBOAT_URL is required (the hosted rowboat origin, e.g. http://localhost:3020)',
    );
  }

  const authSecret = process.env.BETTER_AUTH_SECRET;
  if (isProd && !authSecret) {
    throw new Error(
      'BETTER_AUTH_SECRET is required in production; the dev placeholder would let anyone forge the session cookie',
    );
  }

  return {
    port: Number(process.env.PORT) || 3001,
    host: process.env.BIND_HOST || '127.0.0.1',
    dbPath: process.env.AUTH_DB_PATH || (isProd ? './data/auth.db' : './auth.db'),
    frontendUrl,
    authSecret: authSecret || 'dev-secret-change-me',
    trustedOrigins: [
      ...(isProd ? [] : ['http://localhost:5120']),
      'https://jscad.rkroll.com',
      'https://appleid.apple.com',
      ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
    ],
    providers,
    ...(process.env.EMAIL_SIGNIN_ISSUER
      ? {
          emailSignIn: {
            issuer: process.env.EMAIL_SIGNIN_ISSUER,
            clientName: 'JSCAD',
            isAllowed: () => true,
          },
        }
      : {}),
    rowboatDatabaseId,
    rowboatUrl,
    relayAllowlistPath: process.env.RELAY_ALLOWLIST || '/etc/jscad-relay/providers.json',
    relayInferencePath: process.env.RELAY_INFERENCE || '/etc/jscad-relay/jscad-inference.json',
  };
}
