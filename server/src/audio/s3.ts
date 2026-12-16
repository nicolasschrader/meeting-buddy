import { createHash, createHmac } from 'node:crypto';
import type { S3Config } from '../config.js';

/**
 * AWS Signature Version 4 query-string presigning for S3-compatible stores (AWS S3, Cloudflare R2,
 * MinIO), with node:crypto only. Spec: docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
 */

/** RFC 3986 encoding as SigV4 requires: everything but A-Z a-z 0-9 - . _ ~ is percent-encoded. */
export function uriEncode(value: string, keepSlash = false): string {
  let out = '';
  for (const byte of Buffer.from(value, 'utf8')) {
    const ch = String.fromCharCode(byte);
    if (/[A-Za-z0-9\-._~]/.test(ch) || (keepSlash && ch === '/')) out += ch;
    else out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

const sha256Hex = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const hmac = (key: Buffer | string, s: string) => createHmac('sha256', key).update(s, 'utf8').digest();

function amzDate(d: Date) {
  const iso = d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { dateTime: iso, date: iso.slice(0, 8) };
}

export interface PresignInput {
  method: 'GET' | 'PUT';
  key: string;
  expiresIn: number;
  now?: Date;
}

export function presignS3(cfg: S3Config, input: PresignInput): string {
  if (input.expiresIn < 1 || input.expiresIn > 604_800) throw new Error('expiresIn must be 1..604800 seconds');
  const endpoint = new URL(cfg.endpoint);
  const host = cfg.forcePathStyle ? endpoint.host : `${cfg.bucket}.${endpoint.host}`;
  const basePath = endpoint.pathname.replace(/\/$/, '');
  const canonicalUri = `${basePath}${cfg.forcePathStyle ? `/${uriEncode(cfg.bucket)}` : ''}/${uriEncode(input.key, true)}`;

  const { dateTime, date } = amzDate(input.now ?? new Date());
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const params: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${cfg.accessKeyId}/${scope}`],
    ['X-Amz-Date', dateTime],
    ['X-Amz-Expires', String(input.expiresIn)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  const canonicalQuery = params
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');

  const canonicalRequest = [input.method, canonicalUri, canonicalQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', dateTime, scope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, date);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return `${endpoint.protocol}//${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/** Object keys carry the folder's retention so one bucket lifecycle rule per prefix expires them. */
export function audioObjectKey(input: { retentionDays: number; orgId: string; meetingId: string; fileId: string; ext: string }) {
  return `audio/${input.retentionDays}d/${input.orgId}/${input.meetingId}/${input.fileId}.${input.ext}`;
}
