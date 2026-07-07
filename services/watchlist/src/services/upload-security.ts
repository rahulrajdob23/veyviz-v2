import { Socket } from 'node:net';

export type AllowedUploadType = 'image/jpeg' | 'image/png' | 'image/webp';

type UploadTypeRule = {
  canonicalExtension: string;
  allowedExtensions: string[];
  matches: (buffer: Buffer) => boolean;
};

export type UploadValidationPolicy = {
  allowedTypes: readonly AllowedUploadType[];
};

export type ValidatedUploadPayload = {
  buffer: Buffer;
  contentType: AllowedUploadType;
  extension: string;
  originalExtension?: string;
};

export type ClamAvConfig = {
  host?: string;
  port?: number;
  timeoutMs?: number;
  required?: boolean;
};

export type ClamAvScanResult = {
  engine: 'clamav';
  status: 'clean' | 'skipped';
  response: string;
};

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const rules: Record<AllowedUploadType, UploadTypeRule> = {
  'image/jpeg': {
    canonicalExtension: 'jpg',
    allowedExtensions: ['jpg', 'jpeg'],
    matches: (buffer) =>
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff,
  },
  'image/png': {
    canonicalExtension: 'png',
    allowedExtensions: ['png'],
    matches: (buffer) => buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE),
  },
  'image/webp': {
    canonicalExtension: 'webp',
    allowedExtensions: ['webp'],
    matches: (buffer) =>
      buffer.length >= 12 &&
      buffer.subarray(0, 4).equals(Buffer.from('RIFF')) &&
      buffer.subarray(8, 12).equals(Buffer.from('WEBP')),
  },
};

const DATA_URL_PATTERN =
  /^data:([a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+);base64,([a-z0-9+/=\r\n]+)$/i;

const chunkBuffer = (buffer: Buffer, size: number) => {
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < buffer.length; offset += size) {
    chunks.push(buffer.subarray(offset, Math.min(offset + size, buffer.length)));
  }
  return chunks;
};

const extractExtension = (filename?: string) => {
  if (!filename) return undefined;
  const match = filename.trim().match(/\.([a-z0-9]+)$/i);
  return match ? match[1].toLowerCase() : undefined;
};

const detectContentType = (
  buffer: Buffer,
  allowedTypes: readonly AllowedUploadType[],
): AllowedUploadType | undefined =>
  allowedTypes.find((type) => rules[type].matches(buffer));

export const validateUploadDataUrl = (
  dataUrl: string,
  originalName: string | undefined,
  policy: UploadValidationPolicy,
): ValidatedUploadPayload => {
  const match = dataUrl.match(DATA_URL_PATTERN);
  if (!match) {
    throw new Error('Invalid upload data URL');
  }

  const declaredType = match[1].toLowerCase() as AllowedUploadType;
  if (!policy.allowedTypes.includes(declaredType)) {
    throw new Error(`Unsupported upload content type: ${declaredType}`);
  }

  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0) {
    throw new Error('Upload payload is empty');
  }

  const detectedType = detectContentType(buffer, policy.allowedTypes);
  if (!detectedType) {
    throw new Error('Upload content does not match an allowed file signature');
  }
  if (detectedType !== declaredType) {
    throw new Error(
      `Upload content type mismatch: declared ${declaredType}, detected ${detectedType}`,
    );
  }

  const originalExtension = extractExtension(originalName);
  const rule = rules[detectedType];
  if (originalExtension && !rule.allowedExtensions.includes(originalExtension)) {
    throw new Error(
      `Upload filename extension mismatch: .${originalExtension} is not allowed for ${detectedType}`,
    );
  }

  return {
    buffer,
    contentType: detectedType,
    extension: rule.canonicalExtension,
    originalExtension,
  };
};

export const scanBufferWithClamAv = async (
  buffer: Buffer,
  filename: string,
  config: ClamAvConfig,
): Promise<ClamAvScanResult> => {
  const host = config.host?.trim();
  const port = config.port ?? 3310;
  const timeoutMs = config.timeoutMs ?? 10_000;
  const required = config.required ?? false;

  if (!host) {
    if (required) {
      throw new Error('Malware scanning is required but CLAMAV_HOST is not configured');
    }
    return {
      engine: 'clamav',
      status: 'skipped',
      response: 'skipped:scanner-not-configured',
    };
  }

  return new Promise<ClamAvScanResult>((resolve, reject) => {
    const socket = new Socket();
    const responseChunks: Buffer[] = [];
    let settled = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(error);
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => fail(new Error(`Timed out while scanning upload ${filename}`)));
    socket.on('error', (error) =>
      fail(new Error(`ClamAV scan failed for ${filename}: ${error.message}`)),
    );
    socket.on('data', (chunk) => responseChunks.push(Buffer.from(chunk)));
    socket.on('close', () => {
      if (settled) return;
      settled = true;
      const response = Buffer.concat(responseChunks).toString('utf8').trim();
      if (response.includes('FOUND')) {
        reject(new Error(`Malware detected in upload ${filename}: ${response}`));
        return;
      }
      if (!response.includes('OK')) {
        reject(
          new Error(`Unexpected ClamAV response for ${filename}: ${response || 'empty response'}`),
        );
        return;
      }
      resolve({ engine: 'clamav', status: 'clean', response });
    });

    socket.connect(port, host, () => {
      socket.write(Buffer.from('zINSTREAM\0', 'utf8'));
      for (const chunk of chunkBuffer(buffer, 64 * 1024)) {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(chunk.length, 0);
        socket.write(length);
        socket.write(chunk);
      }
      socket.write(Buffer.alloc(4));
      socket.end();
    });
  });
};

export const clamAvConfigFromEnv = (
  env: NodeJS.ProcessEnv,
  prefix = 'CLAMAV',
): ClamAvConfig => {
  const host = env[`${prefix}_HOST`];
  const portRaw = env[`${prefix}_PORT`];
  const timeoutRaw = env[`${prefix}_TIMEOUT_MS`];
  const requiredRaw = env[`${prefix}_REQUIRED`];

  return {
    host,
    port: portRaw ? Number(portRaw) : undefined,
    timeoutMs: timeoutRaw ? Number(timeoutRaw) : undefined,
    required: /^true$/i.test(requiredRaw ?? ''),
  };
};
