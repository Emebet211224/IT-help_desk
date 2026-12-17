
const readline = require("readline");
const bcrypt = require("bcryptjs");
const pool = require("./db");

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function ask(question) {
  return new Promise((resolve) => {
    rl.question(question, resolve);
  });
}

async function createAdmin() {
  try {
    console.log("\n=== CREATE SUPER ADMIN ===\n");

    const fullName = await ask("Enter full name: ");
    const username = await ask("Enter username: ");
    const email = await ask("Enter email: ");
    const password = await ask("Create password: ");

    if (!fullName.trim() || !username.trim() ||
        !email.trim() || !password) {
      throw new Error("All fields are required.");
    }

    if (password.length < 8) {
      throw new Error("Password must be at least 8 characters.");
    }

    const existing = await pool.query(
      `SELECT id FROM public.users
       WHERE username = $1 OR email = $2`,
      [username.trim(), email.trim()]
    );

    if (existing.rows.length > 0) {
      throw new Error("Username or email already exists.");
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO public.users
       (full_name, username, email, password_hash, role_id, is_active)
       VALUES ($1, $2, $3, $4, 1, TRUE)
       RETURNING id, full_name, username, email, role_id`,
      [
        fullName.trim(),
        username.trim(),
        email.trim(),
        passwordHash
      ]
    );

    console.log("\nSuper Admin created successfully!");
    console.log(result.rows[0]);

  } catch (error) {
    console.error("\nError:", error.message);
  } finally {
    rl.close();
    await pool.end();
  }
}

createAdmin();
