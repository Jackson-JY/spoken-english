import { randomUUID } from 'node:crypto';
import { baselineV1 } from '@spoken/domain';
import type { SpokenDatabase } from './context.js';
import { hashPassword } from './password.js';

export async function seedDatabase(database: SpokenDatabase): Promise<void> {
  if (process.env.NODE_ENV === 'production' && (!process.env.ADMIN_PASSWORD || !process.env.USER_PASSWORD)) {
    throw new Error('Production seeding requires explicit ADMIN_PASSWORD and USER_PASSWORD');
  }
  const adminUsername = process.env.ADMIN_USERNAME || 'admin';
  const adminPassword = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
  const userUsername = process.env.USER_USERNAME || 'demo';
  const userPassword = process.env.USER_PASSWORD || 'Demo12345!';
  await ensureUser(database, adminUsername, adminPassword, 'admin', 'Administrator');
  await ensureUser(database, userUsername, userPassword, 'user', 'Demo Learner');
  await database.query(`insert into settings(id, global_monthly_cap_minutes) values (1, $1)
    on conflict(id) do nothing`, [Number(process.env.GLOBAL_MONTHLY_CAP_MINUTES || 270)]);
  for (const question of baselineV1) {
    await database.query(`insert into questions(id, set_key, version, owner_user_id, mode, prompt_en, reference_answer, objective, tags)
      values ($1, 'baseline_v1', 1, null, $2, $3, $4, $5::jsonb, $6::text[])
      on conflict(id) do nothing`, [question.id, question.mode, question.promptEn, question.referenceAnswer ?? null,
      JSON.stringify(question.objective), question.objective.tags]);
  }
  await database.query(`insert into templates(key, content) values
    ('coach_ack', 'You communicated the main idea. Focus on one precise improvement in the next answer.'),
    ('handbook_heading', 'Spoken English Training Handbook')
    on conflict(key) do nothing`);
}

async function ensureUser(database: SpokenDatabase, username: string, password: string, role: 'admin' | 'user', displayName: string): Promise<void> {
  const existing = await database.one('select id from users where username = $1', [username]);
  if (existing) return;
  await database.query(`insert into users(id, username, password_hash, role, display_name, monthly_cap_minutes)
    values ($1, $2, $3, $4, $5, 60) on conflict(username) do nothing`, [randomUUID(), username, await hashPassword(password), role, displayName]);
}
