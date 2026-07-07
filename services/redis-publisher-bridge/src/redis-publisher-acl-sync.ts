export type RedisAclClient = {
  call: (...args: unknown[]) => Promise<unknown>;
};

const ALLOWED_COMMANDS = new Set(['+xadd', '+ping', '+hello']);
const USERNAME_PATTERN = /^redis_[a-z0-9_]{1,96}$/;
const PASSWORD_HASH_PATTERN = /^#[a-f0-9]{64}$/;
const TENANT_KEY_PATTERN =
  /^~tenant:[a-z0-9][a-z0-9-]{1,62}:(img:stream|analytics:(perimeter|footfall|lnpr|stream))$/;

export function parseAclFragment(fragment: string): string[][] {
  return fragment
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => parseAclLine(line));
}

function readAclUsername(command: string[]): string {
  return command[2] ?? '';
}

function parseAclLine(line: string): string[] {
  const parts = line.split(/\s+/);
  if (parts[0] !== 'user') {
    throw new Error('ACL line must start with user');
  }
  const [, username, state, passwordHash, ...rules] = parts;
  if (!USERNAME_PATTERN.test(username ?? '')) {
    throw new Error(`invalid Redis ACL username ${username ?? '<missing>'}`);
  }
  if (state !== 'on') {
    throw new Error(`Redis ACL user ${username} must be enabled with on`);
  }
  if (!PASSWORD_HASH_PATTERN.test(passwordHash ?? '')) {
    throw new Error(`Redis ACL user ${username} must use a SHA-256 password hash`);
  }

  const keyRules = rules.filter((rule) => rule.startsWith('~'));
  const commandRules = rules.filter((rule) => rule.startsWith('+'));
  if (!keyRules.length) {
    throw new Error(`Redis ACL user ${username} must include tenant key patterns`);
  }
  for (const keyRule of keyRules) {
    if (!keyRule.startsWith('~tenant:')) {
      throw new Error(`raw Redis key pattern is not allowed: ${keyRule}`);
    }
    if (!TENANT_KEY_PATTERN.test(keyRule)) {
      throw new Error(`unsupported Redis key pattern ${keyRule}`);
    }
  }
  for (const commandRule of commandRules) {
    if (!ALLOWED_COMMANDS.has(commandRule)) {
      throw new Error(`unsupported Redis command ${commandRule}`);
    }
  }

  return ['ACL', 'SETUSER', username, state, passwordHash, ...keyRules, ...commandRules];
}

function normalizeAclUsers(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry): entry is string => typeof entry === 'string');
}

export class RedisPublisherAclSync {
  constructor(private readonly redis: RedisAclClient) {}

  async applyFragment(fragment: string): Promise<number> {
    const commands = parseAclFragment(fragment);
    for (const command of commands) {
      await this.redis.call(...command);
    }
    return commands.length;
  }

  async reconcileFragment(
    fragment: string,
  ): Promise<{ appliedUsers: number; disabledUsers: number }> {
    const commands = parseAclFragment(fragment);
    const desiredUsers = new Set(commands.map(readAclUsername));
    const existingUsers = normalizeAclUsers(await this.redis.call('ACL', 'USERS'));
    let disabledUsers = 0;

    for (const username of existingUsers) {
      if (!USERNAME_PATTERN.test(username) || desiredUsers.has(username)) {
        continue;
      }
      await this.redis.call('ACL', 'SETUSER', username, 'off', 'resetkeys', '-@all');
      disabledUsers += 1;
    }

    for (const command of commands) {
      await this.redis.call(...command);
    }

    return { appliedUsers: commands.length, disabledUsers };
  }
}
