
const pool = require("./db");

async function testDatabase() {
    try {
        const result = await pool.query(`
            SELECT
                current_database() AS database,
                current_schema() AS schema,
                (
                    SELECT COUNT(*)
                    FROM information_schema.tables
                    WHERE table_schema = 'public'
                    AND table_type = 'BASE TABLE'
                ) AS table_count;
        `);

        console.log("PostgreSQL connection successful!");
        console.log("Database:", result.rows[0].database);
        console.log("Schema:", result.rows[0].schema);
        console.log("Tables:", result.rows[0].table_count);

    } catch (error) {
        console.error("Database connection failed:");
        console.error(error.message);
    } finally {
        await pool.end();
    }
}

testDatabase();
