import { SQLiteDatabase } from 'expo-sqlite';

export interface User {
  starting_balance: number;
  desired_goal: number;
}

export interface Transaction {
  id: number;
  amount: number;
  type: 'income' | 'expense';
  timestamp: number;
  description: string;
}

/**
 * Migration function called during database initialization.
 * Sets up schemas and initial seeds.
 */
export async function migrateDbIfNeeded(db: SQLiteDatabase) {
  const DATABASE_VERSION = 1;
  
  // Get current user_version
  const result = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const currentDbVersion = result?.user_version ?? 0;
  
  if (currentDbVersion >= DATABASE_VERSION) {
    return;
  }
  
  if (currentDbVersion === 0) {
    // Enable Write-Ahead Logging for better read/write concurrency
    await db.execAsync('PRAGMA journal_mode = WAL;');
    
    // Create User configuration table
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS User (
        id INTEGER PRIMARY KEY DEFAULT 1,
        starting_balance REAL NOT NULL,
        desired_goal REAL NOT NULL
      );
    `);
    
    // Create Transactions ledger table
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS Transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        amount REAL NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('income', 'expense')),
        timestamp INTEGER NOT NULL,
        description TEXT NOT NULL
      );
    `);
    
    // Pre-populate with default user data if none exists
    const userCountResult = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) as count FROM User');
    const count = userCountResult?.count ?? 0;
    if (count === 0) {
      await db.runAsync(
        'INSERT INTO User (id, starting_balance, desired_goal) VALUES (1, 0.0, 0.0)'
      );
    }
  }
  
  // Update version
  await db.execAsync(`PRAGMA user_version = ${DATABASE_VERSION};`);
}

/**
 * Fetch the single user config settings (Starting Balance & Savings Goal)
 */
export async function fetchUser(db: SQLiteDatabase): Promise<User> {
  const result = await db.getFirstAsync<User>(
    'SELECT starting_balance, desired_goal FROM User WHERE id = 1'
  );
  return result || { starting_balance: 0.0, desired_goal: 0.0 };
}

/**
 * Update the user configurations in the database
 */
export async function updateUser(
  db: SQLiteDatabase,
  startingBalance: number,
  desiredGoal: number
): Promise<void> {
  await db.runAsync(
    'INSERT OR REPLACE INTO User (id, starting_balance, desired_goal) VALUES (1, ?, ?)',
    [startingBalance, desiredGoal]
  );
}

/**
 * Fetch all transaction records, sorted from newest to oldest
 */
export async function fetchTransactions(db: SQLiteDatabase): Promise<Transaction[]> {
  const results = await db.getAllAsync<Transaction>(
    'SELECT id, amount, type, timestamp, description FROM Transactions ORDER BY timestamp DESC'
  );
  return results || [];
}

/**
 * Add a new transaction record to the ledger
 */
export async function addTransaction(
  db: SQLiteDatabase,
  amount: number,
  type: 'income' | 'expense',
  description: string
): Promise<void> {
  await db.runAsync(
    'INSERT INTO Transactions (amount, type, timestamp, description) VALUES (?, ?, ?, ?)',
    [amount, type, Date.now(), description]
  );
}

/**
 * Delete a transaction record from the ledger
 */
export async function deleteTransaction(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM Transactions WHERE id = ?', [id]);
}

/**
 * Wipe all transaction ledger records and reset user settings to default values.
 */
export async function resetDatabase(db: SQLiteDatabase): Promise<void> {
  // Wipe transactions ledger
  await db.execAsync('DELETE FROM Transactions;');
  
  // Wipe and reset User configuration settings
  await db.execAsync('DELETE FROM User;');
  
  // Re-seed the default unconfigured user row (with starting balance 0.0 and goal 0.0)
  await db.runAsync(
    'INSERT INTO User (id, starting_balance, desired_goal) VALUES (1, 0.0, 0.0)'
  );
}
