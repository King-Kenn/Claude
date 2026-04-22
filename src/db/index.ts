import { Pool } from 'pg';

export const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
});

db.on('error', (err) => {
  console.error('Unexpected DB pool error', err);
});
