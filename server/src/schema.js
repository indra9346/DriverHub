// The MySQL / MariaDB schema, generated from tables.js.
import { TABLES } from './tables.js';

const ID = 'CHAR(36) CHARACTER SET ascii COLLATE ascii_bin';
const SQL_TYPES = {
  uuid: () => ID, text: () => 'MEDIUMTEXT', key: c => `VARCHAR(${c.size})`, int: () => 'INT', real: () => 'DOUBLE',
  bool: () => 'TINYINT(1)', ts: () => 'DATETIME(6)', date: () => 'DATE', list: () => 'MEDIUMTEXT', enum: () => 'VARCHAR(32)'
};
const OPTIONS = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin';

const SERVER_TABLES = [
  `CREATE TABLE IF NOT EXISTS users (
  id ${ID} NOT NULL, email VARCHAR(255) NOT NULL, encrypted_password VARCHAR(100) NOT NULL,
  user_metadata MEDIUMTEXT NOT NULL, email_confirmed_at DATETIME(6) NULL, last_sign_in_at DATETIME(6) NULL,
  banned_until DATETIME(6) NULL, created_at DATETIME(6) NOT NULL, updated_at DATETIME(6) NOT NULL,
  PRIMARY KEY (id), UNIQUE KEY users_email_key (email)
) ${OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS user_sessions (
  id ${ID} NOT NULL, user_id ${ID} NOT NULL, method VARCHAR(20) NOT NULL, created_at DATETIME(6) NOT NULL,
  refreshed_at DATETIME(6) NOT NULL, PRIMARY KEY (id), KEY user_sessions_user (user_id),
  CONSTRAINT user_sessions_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ${OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS refresh_tokens (
  token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, session_id ${ID} NOT NULL,
  parent_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL, created_at DATETIME(6) NOT NULL, used_at DATETIME(6) NULL,
  PRIMARY KEY (token_hash), KEY refresh_tokens_session (session_id),
  CONSTRAINT refresh_tokens_session_fkey FOREIGN KEY (session_id) REFERENCES user_sessions (id) ON DELETE CASCADE
) ${OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS recovery_codes (
  user_id ${ID} NOT NULL, code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, attempts INT NOT NULL DEFAULT 0,
  created_at DATETIME(6) NOT NULL, expires_at DATETIME(6) NOT NULL, PRIMARY KEY (user_id),
  CONSTRAINT recovery_codes_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ${OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS stored_files (
  id ${ID} NOT NULL, bucket VARCHAR(63) NOT NULL, path VARCHAR(500) NOT NULL,
  path_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, content_type VARCHAR(150) NOT NULL, size INT NOT NULL,
  sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, cache_seconds INT NOT NULL DEFAULT 3600, owner ${ID} NULL,
  created_at DATETIME(6) NOT NULL, PRIMARY KEY (id), UNIQUE KEY stored_files_path (path_hash)
) ${OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS stored_file_parts (
  file_id ${ID} NOT NULL, part INT NOT NULL, bytes MEDIUMBLOB NOT NULL, PRIMARY KEY (file_id, part),
  CONSTRAINT stored_file_parts_file_fkey FOREIGN KEY (file_id) REFERENCES stored_files (id) ON DELETE CASCADE
) ${OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS change_log (
  id BIGINT NOT NULL, table_name VARCHAR(64) NOT NULL, audience MEDIUMTEXT NOT NULL, created_at DATETIME(6) NOT NULL,
  PRIMARY KEY (id), KEY change_log_created (created_at)
) ${OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS change_counter (id TINYINT NOT NULL PRIMARY KEY, value BIGINT NOT NULL) ${OPTIONS}`,
  'INSERT IGNORE INTO change_counter (id, value) VALUES (1, 0)',
  `CREATE TABLE IF NOT EXISTS server_secrets (name VARCHAR(50) NOT NULL PRIMARY KEY, value VARCHAR(255) NOT NULL) ${OPTIONS}`
];

function createTable(table) {
  const lines = Object.entries(table.columns).map(([name, c]) => `\`${name}\` ${SQL_TYPES[c.type](c)} ${c.notNull ? 'NOT NULL' : 'NULL'}`);
  const cols = names => names.map(n => `\`${n}\``).join(', ');
  lines.push(`PRIMARY KEY (\`${table.primary}\`)`);
  for (const u of table.unique || []) lines.push(`UNIQUE KEY ${table.name}_${u.join('_')}_key (${cols(u)})`);
  for (const i of table.index || []) lines.push(`KEY ${table.name}_${i.join('_')}_idx (${cols(i)})`);
  for (const [column, target, onDelete] of table.foreign || []) {
    lines.push(`CONSTRAINT ${table.name}_${column}_fkey FOREIGN KEY (\`${column}\`) REFERENCES ${target} (id) ON DELETE ${onDelete}`);
  }
  return `CREATE TABLE IF NOT EXISTS ${table.name} (\n  ${lines.join(',\n  ')}\n) ${OPTIONS}`;
}

// tables.js lists parents before children, except that companies must exist before jobs (it does).
export const schemaStatements = () => [
  ...SERVER_TABLES,
  ...Object.values(TABLES).map(createTable),
  `INSERT IGNORE INTO driverhub_settings (\`key\`, \`value\`, updated_at) VALUES ('free_job_posts_per_employer', '2', UTC_TIMESTAMP(6))`
];
