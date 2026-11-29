export type RedisAclClient = {
  call: (...args: unknown[]) => Promise<unknown>;
};

const ALLOWED_COMMANDS = new Set(['+xadd', '+ping', '+hello']);
const USERNAME_PATTERN = /^redis_[a-z0-9_]{1,96}$/;
const PASSWORD_HASH_PATTERN = /^#[a-f0-9]{64}$/;
// v1 `~tenant:<t>:<stream>` and v2 `~tenant:<t>:publisher:<username>:<stream>`. The v2 form
// scopes the grant to one ACL user, so Redis refuses a write under another publisher's name.
const TENANT_KEY_PATTERN =
  /^~tenant:[a-z0-9][a-z0-9-]{1,62}:(?:publisher:redis_[a-z0-9_]{1,96}:)?(?:img:stream|analytics:(?:perimeter|footfall|lnpr|stream))$/;
const MEASUREMENT_V2_KEY_PATTERN =
  /^~tenant:[a-z0-9][a-z0-9-]{1,62}:publisher:redis_[a-z0-9_]{1,96}:analytics:measurements:v2$/;
/** The publisher segment of a v2 grant. It must name the user the line grants, or the
 * key prefix stops being an identity: `user redis_a ... ~tenant:t:publisher:redis_b:...`
 * would let A write keys the bridge attributes to B. */
const V2_KEY_OWNER_PATTERN = /^~tenant:[a-z0-9][a-z0-9-]*:publisher:(redis_[a-z0-9_]+):/;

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
    if (!TENANT_KEY_PATTERN.test(keyRule) && !MEASUREMENT_V2_KEY_PATTERN.test(keyRule)) {
      throw new Error(`unsupported Redis key pattern ${keyRule}`);
    }
    const keyOwner = V2_KEY_OWNER_PATTERN.exec(keyRule)?.[1];
    if (keyOwner && keyOwner !== username) {
      throw new Error(
        `Redis ACL user ${username} must not be granted publisher-scoped key ${keyRule} owned by ${keyOwner}`,
      );
    }
  }
  for (const commandRule of commandRules) {
    if (!ALLOWED_COMMANDS.has(commandRule)) {
      throw new Error(`unsupported Redis command ${commandRule}`);
    }
  }

  // `reset` leads the rule list, not a separate call: ACL SETUSER applies its rules in order
  // and either commits all of them or none, so one round trip clears the user's old keys,
  // passwords and commands and rebuilds them. Without it SETUSER is additive, and a v1 -> v2
  // cutover would leave the old v1 key grant live for the shared prefix another publisher
  // still writes. Splitting reset and rebuild into two calls would open a lockout window if
  // the process died between them; here a crash mid-command leaves the previous state intact.
  return ['ACL', 'SETUSER', username, 'reset', state, passwordHash, ...keyRules, ...commandRules];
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
      // `reset` over `resetkeys -@all`: the stale user's password must die with its grants,
      // or a revoked publisher keeps working credentials against a re-enabled name.
      await this.redis.call('ACL', 'SETUSER', username, 'reset', 'off');
      disabledUsers += 1;
    }

    for (const command of commands) {
      await this.redis.call(...command);
    }

    return { appliedUsers: commands.length, disabledUsers };
  }
}
