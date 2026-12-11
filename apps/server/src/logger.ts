import pino, { type LoggerOptions } from 'pino';

export function loggerOptions(level: string, pretty: boolean): LoggerOptions {
  return {
    level,
    base: { service: 'zaidentia' },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'password',
        '*.password',
        'totpCode',
        '*.totpCode',
        'token',
        '*.token',
      ],
      censor: '[REDACTED]',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(pretty ? { transport: { target: 'pino-pretty', options: { singleLine: true } } } : {}),
  };
}

export function createLogger(level: string, pretty: boolean) {
  return pino(loggerOptions(level, pretty));
}

export type Logger = pino.Logger;
