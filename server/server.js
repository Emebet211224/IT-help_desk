
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const pool = require("./db");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const authenticateToken = require("./middleware/auth.middleware");
const authorizeRoles = require("./middleware/role.middleware");
const dashboardRoutes = require("./routes/dashboard.routes");
const userRoutes = require("./routes/users.routes");
const branchRoutes = require("./routes/branches.routes");
const userBranchRoutes = require("./routes/userBranches.routes");
const reportsRoutes = require("./routes/reports.routes");
const ticketAssignmentRoutes = require("./routes/ticketAssignments.routes");
const ticketWorkflowRoutes = require("./routes/ticketWorkflow.routes");
const app = express();
require("dotenv").config();
app.use(cors());
app.use(express.json());
app.use("/api/tickets", ticketWorkflowRoutes);

// GET notifications for the logged-in user
app.get("/api/notifications", authenticateToken, async (req, res) => {
  try {
    const userId = Number(req.user.id);

    const result = await pool.query(
      `SELECT
         notification_id,
         ticket_id,
         notification_type,
         message,
         is_read,
         created_at
       FROM public.notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 30`,
      [userId]
    );

    const unreadResult = await pool.query(
      `SELECT COUNT(*)::int AS unread_count
       FROM public.notifications
       WHERE user_id = $1 AND is_read = false`,
      [userId]
    );

    res.json({
      notifications: result.rows,
      unread_count: unreadResult.rows[0].unread_count
    });
  } catch (error) {
    console.error("Load notifications error:", error);
    res.status(500).json({ message: "Unable to load notifications." });
  }
});

// MARK ONE notification as read
app.patch("/api/notifications/:notificationId/read", authenticateToken, async (req, res) => {
  try {
    const userId = Number(req.user.id);
    const notificationId = Number(req.params.notificationId);

    const result = await pool.query(
      `UPDATE public.notifications
       SET is_read = true
       WHERE notification_id = $1 AND user_id = $2
       RETURNING notification_id`,
      [notificationId, userId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ message: "Notification not found." });
    }

    res.json({ message: "Notification marked as read." });
  } catch (error) {
    console.error("Mark notification read error:", error);
    res.status(500).json({ message: "Unable to update notification." });
  }
});

// User Login API
app.post("/api/login", async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        message: "Username and password are required"
      });
    }

    const result = await pool.query(
      `SELECT
          u.id,
          u.full_name,
          u.username,
          u.email,
          u.password_hash,
          u.role_id,
          u.branch_id,
          u.is_active,
          r.role_name
       FROM public.users u
       LEFT JOIN public.roles r
          ON r.role_id = u.role_id
       WHERE u.username = $1 OR u.email = $1
       LIMIT 1`,
      [username.trim()]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        message: "Invalid username or password"
      });
    }

    const user = result.rows[0];

    if (!user.is_active) {
      return res.status(403).json({
        message: "Your account is inactive"
      });
    }

    const passwordMatch = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!passwordMatch) {
      return res.status(401).json({
        message: "Invalid username or password"
      });
    }

    if (!process.env.JWT_SECRET) {
      throw new Error("JWT_SECRET is not configured");
    }

    const token = jwt.sign(
      {
        id: user.id,
        role_id: user.role_id,
        role_name: user.role_name,
        branch_id: user.branch_id
      },
      process.env.JWT_SECRET,
      { expiresIn: "8h" }
    );

    res.json({
      message: "Login successful",
      token,
      user: {
        id: user.id,
        full_name: user.full_name,
        username: user.username,
        email: user.email,
        role_id: user.role_id,
        role_name: user.role_name,
        branch_id: user.branch_id
      }
    });

  } catch (error) {
    console.error("Login error:", error.message);
    res.status(500).json({
      message: "Unable to log in"
    });
  }
});

// Get data for the Create Ticket form
 app.get("/api/ticket-form-data", authenticateToken, async (req, res) => {

  try {
    const [
      branches,
      departments,
      categories,
      priorities,
      slas
    ] = await Promise.all([
      pool.query("SELECT * FROM public.branches ORDER BY branch_name"),
      pool.query("SELECT * FROM public.departments ORDER BY department_name"),
      pool.query("SELECT * FROM public.categories ORDER BY category_name"),
      pool.query("SELECT * FROM public.priorities ORDER BY id"),
      pool.query("SELECT * FROM public.slas ORDER BY id")
    ]);

    res.json({
      branches: branches.rows,
      departments: departments.rows,
      categories: categories.rows,
      priorities: priorities.rows,
      slas: slas.rows
    });
  } catch (error) {
  console.error("Ticket form data error:", error.message);
  res.status(500).json({
    message: error.message
  });
}
});
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/reports", reportsRoutes);
app.use("/api/users", userRoutes);
app.use("/api/branches", branchRoutes);
app.use("/api/user-branches", userBranchRoutes);
app.use("/api/ticket-assignments", ticketAssignmentRoutes);
// Homepage
app.get("/", (req, res) => {
  res.send("Helpdesk Backend is running!");
});

// Test PostgreSQL connection
app.get("/db-test", async (req, res) => {
  try {
    const result = await pool.query("SELECT NOW()");

    res.json({
      message: "PostgreSQL connected successfully!",
      time: result.rows[0].now
    });
  } catch (error) {
    console.error(error.message);
    res.status(500).json({
      message: "Database connection failed"
    });
  }
});
// Check database information
app.get("/db-info", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        current_database() AS database_name,
        current_schema() AS schema_name,
        current_user AS database_user,
        to_regclass('public.tickets') AS tickets_table;
    `);

    res.json(result.rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get recent tickets

app.get("/api/tickets", authenticateToken, async (req, res) => {
  try {
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);
    const branchId = req.user.branch_id
      ? Number(req.user.branch_id)
      : null;

    let visibilityCondition = "";
    let queryParams = [];

    // Super Admin: all branches
    if (roleId === 1) {
      visibilityCondition = "";
    }

    // IT Specialist: all tickets from assigned branches
    else if (roleId === 2) {
      queryParams = [userId];

      visibilityCondition = `
        WHERE EXISTS (
          SELECT 1
          FROM public.user_branches ub
          WHERE ub.user_id = $1
            AND ub.branch_id = t.branch_id
        )
      `;
    }

    // Branch User: only their own branch
    else if (roleId === 3) {
      if (!branchId) {
        return res.status(403).json({
          message: "Your account is not assigned to a branch."
        });
      }

      queryParams = [branchId];

      visibilityCondition = `
        WHERE t.branch_id = $1
      `;
    }

    else {
      return res.status(403).json({
        message: "You are not authorized to view tickets."
      });
    }

    const result = await pool.query(`
      SELECT
        t.ticket_id,
        t.ticket_number AS id,
        b.branch_name AS branch,
        t.subject AS issue,
        c.category_name AS category,
        p.priority_name AS priority,
        t.status,
        COALESCE(u.full_name, 'Unassigned') AS assigned

      FROM public.tickets AS t

      LEFT JOIN public.branches AS b
        ON b.branch_id = t.branch_id

      LEFT JOIN public.categories AS c
        ON c.id = t.category_id

      LEFT JOIN public.priorities AS p
        ON p.id = t.priority_id

      LEFT JOIN public.ticket_assignments AS ta
        ON ta.ticket_id = t.ticket_id
        AND ta.assignment_status = 'Assigned'
        AND ta.unassigned_at IS NULL

      LEFT JOIN public.users AS u
        ON u.id = ta.assigned_to

      ${visibilityCondition}

      ORDER BY t.created_at DESC;
    `, queryParams);

    res.json(result.rows);

  } catch (error) {
    console.error("Tickets API error:", error.message);

    res.status(500).json({
      message: "Unable to retrieve tickets",
      error: error.message
    });
  }
});
app.patch("/api/tickets/:ticketId/start-work", authenticateToken, async (req, res) => {
  try {
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);
    const ticketId = Number(req.params.ticketId);

    if (roleId !== 2) {
      return res.status(403).json({
        message: "Only IT Specialists can start work."
      });
    }

    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      return res.status(400).json({
        message: "Invalid ticket ID."
      });
    }

    const assignment = await pool.query(
      `SELECT assignment_id
       FROM public.ticket_assignments
       WHERE ticket_id = $1
         AND assigned_to = $2
         AND assignment_status = 'Assigned'
         AND unassigned_at IS NULL`,
      [ticketId, userId]
    );

    if (assignment.rows.length === 0) {
      return res.status(403).json({
        message: "This ticket is not currently assigned to you."
      });
    }

    const result = await pool.query(
      `UPDATE public.tickets
       SET status = 'In Progress',
           updated_at = CURRENT_TIMESTAMP
       WHERE ticket_id = $1
         AND status = 'Assigned'
       RETURNING ticket_id, status`,
      [ticketId]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({
        message: "Ticket must have Assigned status before work can start."
      });
    }

    await pool.query(
      `INSERT INTO public.ticket_history
       (ticket_id, changed_by, action, old_value, new_value, change_details)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        ticketId,
        userId,
        "Start Work",
        "Assigned",
        "In Progress",
        "IT Specialist started working on the ticket."
      ]
    );

    res.json({
      success: true,
      message: "Work started successfully.",
      ticket: result.rows[0]
    });

  } catch (error) {
    console.error("Start Work error:", error.message);

    res.status(500).json({
      message: "Unable to start work.",
      error: error.message
    });
  }
});
app.patch("/api/tickets/:ticketId/accept", authenticateToken, async (req, res) => {
  try {
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);
    const ticketId = Number(req.params.ticketId);

    if (roleId !== 2) {
      return res.status(403).json({
        message: "Only IT Specialists can accept tickets."
      });
    }

    const assignment = await pool.query(
      `SELECT assignment_id
       FROM public.ticket_assignments
       WHERE ticket_id = $1
         AND assigned_to = $2
         AND assignment_status = 'Assigned'
         AND unassigned_at IS NULL`,
      [ticketId, userId]
    );

    if (assignment.rows.length === 0) {
      return res.status(403).json({
        message: "This ticket is not assigned to you."
      });
    }

    res.json({
      success: true,
      message: "Ticket accepted successfully."
    });

  } catch (error) {
    console.error("Accept Ticket error:", error.message);
    res.status(500).json({
      message: "Unable to accept ticket."
    });
  }
});
      // Check that the ticket exists
      
app.delete(
  "/api/tickets/:id",
  authenticateToken,
  authorizeRoles(1),
  async (req, res) => {
    const client = await pool.connect();
    let transactionStarted = false;

    try {
      const ticketId = req.params.id;

      await client.query("BEGIN");
      transactionStarted = true;

      const ticket = await client.query(
        "SELECT ticket_id FROM public.tickets WHERE ticket_id = $1",
        [ticketId]
      );

      if (ticket.rows.length === 0) {
        await client.query("ROLLBACK");
        transactionStarted = false;

        return res.status(404).json({
          message: "Ticket not found."
        });
      }

      // Delete related records first
      await client.query(
        "DELETE FROM public.attachments WHERE ticket_id = $1",
        [ticketId]
      );

      await client.query(
        "DELETE FROM public.notifications WHERE ticket_id = $1",
        [ticketId]
      );

      await client.query(
        "DELETE FROM public.ticket_assignments WHERE ticket_id = $1",
        [ticketId]
      );

      await client.query(
        "DELETE FROM public.ticket_comments WHERE ticket_id = $1",
        [ticketId]
      );

      await client.query(
        "DELETE FROM public.ticket_history WHERE ticket_id = $1",
        [ticketId]
      );

      await client.query(
        "DELETE FROM public.tickets WHERE ticket_id = $1",
        [ticketId]
      );

      await client.query("COMMIT");
      transactionStarted = false;

      return res.json({
        message: "Ticket and related records deleted successfully."
      });

    } catch (error) {
      if (transactionStarted) {
        await client.query("ROLLBACK");
      }

      console.error("Delete ticket error:", error.message);

      return res.status(500).json({
        message: "Unable to delete ticket.",
        error: error.message
      });

    } finally {
      client.release();
    }
  }
);

// Create a new ticket

app.post(
  "/api/tickets",
  authenticateToken,
  authorizeRoles(1, 2, 3),
  async (req, res) => {
  try {
    const {
      subject,
      description,
      branch_id,
      department_id,
      category_id,
      priority_id,
      sla_id
    } = req.body;

    if (!subject || !subject.trim()) {
      return res.status(400).json({
        message: "Ticket subject is required"
      });
    }

    const ids = {
      branch_id: Number(branch_id),
      department_id: Number(department_id),
      category_id: Number(category_id),
      priority_id: Number(priority_id),
      sla_id: Number(sla_id)
    };

    for (const [field, value] of Object.entries(ids)) {
      if (!Number.isInteger(value) || value <= 0) {
        return res.status(400).json({
          message: `${field} is required`
        });
      }
    }

    // Confirm that the selected SLA belongs to the selected priority
    const slaCheck = await pool.query(
      `SELECT id FROM public.slas
       WHERE id = $1 AND priority_id = $2`,
      [ids.sla_id, ids.priority_id]
    );

    if (slaCheck.rows.length === 0) {
      return res.status(400).json({
        message: "Selected SLA does not match the priority"
      });
    }

    const ticketNumber = `TKT-${Date.now()}`;

    const result = await pool.query(
      `INSERT INTO public.tickets (
        ticket_number,
        subject,
        description,
        branch_id,
        department_id,
        category_id,
        priority_id,
        sla_id,
        status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Open')
      RETURNING *`,
      [
        ticketNumber,
        subject.trim(),
        description || null,
        ids.branch_id,
        ids.department_id,
        ids.category_id,
        ids.priority_id,
        ids.sla_id
      ]
    );

    res.status(201).json({
      message: "Ticket created successfully",
      ticket: result.rows[0]
    });

  } catch (error) {
    console.error("Create ticket error:", error.message);

    res.status(500).json({
      message: "Unable to create ticket",
      error: error.message
    });
  }
});
app.get("/api/test-check", (req, res) => {
  res.send("Updated server.js is working!");
});

// Create a new ticket with automatic branch-based assignment
app.post(
  "/api/tickets",
  authenticateToken,
  authorizeRoles(1, 2, 3),
  async (req, res) => {
    try {
      const {
        subject,
        description,
        branch_id,
        department_id,
        category_id,
        priority_id,
        sla_id
      } = req.body;

      if (!subject || !subject.trim()) {
        return res.status(400).json({
          message: "Ticket subject is required"
        });
      }

      const ids = {
        branch_id: Number(branch_id),
        department_id: Number(department_id),
        category_id: Number(category_id),
        priority_id: Number(priority_id),
        sla_id: Number(sla_id)
      };

      for (const [field, value] of Object.entries(ids)) {
        if (!Number.isInteger(value) || value <= 0) {
          return res.status(400).json({
            message: `${field} is required`
          });
        }
      }
app.post("/api/tickets/:ticketId/comments", authenticateToken, async (req, res) => {
    console.log("COMMENTS ROUTE HIT");
  try {
    const ticketId = Number(req.params.ticketId);
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);
    const { comment_text, is_internal = false } = req.body;

    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      return res.status(400).json({ message: "Invalid ticket ID." });
    }

    if (!comment_text || !comment_text.trim()) {
      return res.status(400).json({ message: "Please enter a reply." });
    }

    if (typeof is_internal !== "boolean") {
      return res.status(400).json({ message: "Invalid comment type." });
    }

    if (![1, 2, 3].includes(roleId)) {
      return res.status(403).json({ message: "Unauthorized user." });
    }

    if (is_internal && roleId !== 2) {
      return res.status(403).json({
        message: "Only IT Specialists can add internal notes."
      });
    }

    const access = await pool.query(
      `SELECT t.ticket_id
       FROM public.tickets t
       WHERE t.ticket_id = $1
       AND (
         $2 = 1
         OR (
           $2 = 2 AND EXISTS (
             SELECT 1 FROM public.user_branches ub
             WHERE ub.user_id = $3
             AND ub.branch_id = t.branch_id
           )
         )
         OR (
           $2 = 3 AND EXISTS (
             SELECT 1 FROM public.users u
             WHERE u.id = $3
             AND u.branch_id = t.branch_id
           )
         )
       )`,
      [ticketId, roleId, userId]
    );

    if (access.rows.length === 0) {
      return res.status(403).json({
        message: "You are not authorized to reply to this ticket."
      });
    }

    const result = await pool.query(
      `INSERT INTO public.ticket_comments
       (ticket_id, user_id, comment_text, is_internal)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [ticketId, userId, comment_text.trim(), is_internal]
    );

    res.status(201).json({
      success: true,
      message: "Reply added successfully.",
      comment: result.rows[0]
    });

  } catch (error) {
    console.error("Ticket comment error:", error.message);
    res.status(500).json({
      message: "Unable to add reply."
    });
  }
});
app.get("/api/tickets/:ticketId/comments", authenticateToken, async (req, res) => {
  try {
    const ticketId = Number(req.params.ticketId);
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);

    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      return res.status(400).json({
        message: "Invalid ticket ID."
      });
    }

    // Check that the ticket exists
    const ticket = await pool.query(
      "SELECT ticket_id FROM public.tickets WHERE ticket_id = $1",
      [ticketId]
    );

    if (ticket.rows.length === 0) {
      return res.status(404).json({
        message: "Ticket not found."
      });
    }

    // Show internal notes only to IT Specialists and Super Admins
    const showInternal = roleId === 1 || roleId === 2;

    const result = await pool.query(
      `SELECT
         tc.comment_id,
         tc.ticket_id,
         tc.user_id,
         u.full_name,
         tc.comment_text,
         tc.is_internal,
         tc.created_at
       FROM public.ticket_comments tc
       LEFT JOIN public.users u ON u.id = tc.user_id
       WHERE tc.ticket_id = $1
         AND ($2 = TRUE OR tc.is_internal = FALSE)
       ORDER BY tc.created_at ASC`,
      [ticketId, showInternal]
    );

    res.json({
      success: true,
      comments: result.rows
    });

  } catch (error) {
    console.error("Get ticket comments error:", error.message);
    res.status(500).json({
      message: "Unable to retrieve replies.",
      error: error.message
    });
  }
});
// Set ticket to Pending
app.patch("/api/tickets/:ticketId/pending", authenticateToken, async (req, res) => {
  try {
    const ticketId = Number(req.params.ticketId);
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);
    const { reason } = req.body;

    if (roleId !== 2) {
      return res.status(403).json({ message: "Only IT Specialists can set Pending." });
    }

    if (!reason || !reason.trim()) {
      return res.status(400).json({ message: "Please provide a reason." });
    }

    const assignment = await pool.query(
      `SELECT assignment_id
       FROM public.ticket_assignments
       WHERE ticket_id = $1
         AND assigned_to = $2
         AND assignment_status = 'Assigned'
         AND unassigned_at IS NULL`,
      [ticketId, userId]
    );

    if (assignment.rows.length === 0) {
      return res.status(403).json({ message: "This ticket is not assigned to you." });
    }

    const result = await pool.query(
      `UPDATE public.tickets
       SET status = 'Pending', updated_at = CURRENT_TIMESTAMP
       WHERE ticket_id = $1 AND status = 'In Progress'
       RETURNING ticket_id, status`,
      [ticketId]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ message: "Only In Progress tickets can be set to Pending." });
    }

    await pool.query(
      `INSERT INTO public.ticket_history
       (ticket_id, changed_by, action, old_value, new_value, change_details)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [ticketId, userId, "Set Pending", "In Progress", "Pending", reason.trim()]
    );

    res.json({ success: true, message: "Ticket set to Pending.", ticket: result.rows[0] });

  } catch (error) {
    console.error("Pending error:", error.message);
    res.status(500).json({ message: "Unable to set ticket to Pending." });
  }
});


// Resume ticket work
app.patch("/api/tickets/:ticketId/resume", authenticateToken, async (req, res) => {
  try {
    const ticketId = Number(req.params.ticketId);
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);

    if (roleId !== 2) {
      return res.status(403).json({ message: "Only IT Specialists can resume work." });
    }

    const assignment = await pool.query(
      `SELECT assignment_id
       FROM public.ticket_assignments
       WHERE ticket_id = $1
         AND assigned_to = $2
         AND assignment_status = 'Assigned'
         AND unassigned_at IS NULL`,
      [ticketId, userId]
    );

    if (assignment.rows.length === 0) {
      return res.status(403).json({ message: "This ticket is not assigned to you." });
    }

    const result = await pool.query(
      `UPDATE public.tickets
       SET status = 'In Progress', updated_at = CURRENT_TIMESTAMP
       WHERE ticket_id = $1 AND status = 'Pending'
       RETURNING ticket_id, status`,
      [ticketId]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ message: "Only Pending tickets can be resumed." });
    }

    await pool.query(
      `INSERT INTO public.ticket_history
       (ticket_id, changed_by, action, old_value, new_value, change_details)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [ticketId, userId, "Resume Work", "Pending", "In Progress", "Work resumed by IT Specialist."]
    );

    res.json({ success: true, message: "Work resumed.", ticket: result.rows[0] });

  } catch (error) {
    console.error("Resume error:", error.message);
    res.status(500).json({ message: "Unable to resume work." });
  }
});
      // Confirm that the selected SLA belongs to the selected priority
      const slaCheck = await pool.query(
        `SELECT id FROM public.slas
         WHERE id = $1 AND priority_id = $2`,
        [ids.sla_id, ids.priority_id]
      );

      if (slaCheck.rows.length === 0) {
        return res.status(400).json({
          message: "Selected SLA does not match the priority"
        });
      }

      const ticketNumber = `TKT-${Date.now()}`;

      // Create the ticket
      const result = await pool.query(
        `INSERT INTO public.tickets (
          ticket_number,
          subject,
          description,
          branch_id,
          department_id,
          category_id,
          priority_id,
          sla_id,
          status,
          created_by
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'Open', $9)
        RETURNING *`,
        [
          ticketNumber,
          subject.trim(),
          description || null,
          ids.branch_id,
          ids.department_id,
          ids.category_id,
          ids.priority_id,
          ids.sla_id,
          req.user.id
        ]
      );

      const newTicket = result.rows[0];

     
// Find the available IT Specialist assigned to this branch
// who has the lowest active ticket workload
const specialist = await pool.query(
  `SELECT
      u.id,
      u.full_name,
      u.max_open_tickets,
      COUNT(ta.assignment_id) AS assigned_tickets
   FROM public.user_branches ub
   JOIN public.users u ON u.id = ub.user_id
   LEFT JOIN public.ticket_assignments ta
      ON ta.assigned_to = u.id
      AND ta.assignment_status = 'Assigned'
      AND ta.unassigned_at IS NULL
   LEFT JOIN public.tickets t
      ON t.ticket_id = ta.ticket_id
      AND t.status IN ('Open', 'In Progress')
   WHERE ub.branch_id = $1
     AND u.role_id = 2
     AND u.is_active = TRUE
     AND u.availability = 'Available'
  GROUP BY
    u.id,
    u.full_name,
    u.max_open_tickets,
    ub.assigned_at
   HAVING COUNT(
      CASE
        WHEN t.ticket_id IS NOT NULL THEN ta.assignment_id
      END
   ) < u.max_open_tickets
   ORDER BY assigned_tickets ASC, ub.assigned_at ASC
   LIMIT 1`,
  [ids.branch_id]
);

let assignedTo = null;

      // Automatically assign the ticket if a specialist exists
      if (specialist.rows.length > 0) {
        const selectedSpecialist = specialist.rows[0];

        await pool.query(
          `INSERT INTO public.ticket_assignments (
            ticket_id,
            assigned_to,
            assigned_by,
            assignment_status,
            notes
          )
          VALUES ($1, $2, $3, 'Assigned', $4)`,
          [
            newTicket.ticket_id,
            selectedSpecialist.id,
            req.user.id,
            'Automatically assigned based on branch'
          ]
        );

        assignedTo = selectedSpecialist.full_name;
        await pool.query(
  `UPDATE public.tickets
   SET status = 'Assigned',
       updated_at = CURRENT_TIMESTAMP
   WHERE ticket_id = $1`,
  [newTicket.ticket_id]
);

newTicket.status = 'Assigned';
      }

      res.status(201).json({
        message: "Ticket created successfully",
        ticket: newTicket,
        assignedTo: assignedTo || "Unassigned"
      });

    } catch (error) {
      console.error("Create ticket error:", error.message);

      res.status(500).json({
        message: "Unable to create ticket",
        error: error.message
      });
    }
  }
);
// Test protected Super Admin access
app.get(
  "/api/admin-test",
  authenticateToken,
  authorizeRoles(1),
  (req, res) => {
    res.json({
      message: "Welcome! Super Admin access confirmed.",
      user: req.user
    });
  }
);

// Resolve ticket
app.patch("/api/tickets/:ticketId/resolve", authenticateToken, async (req, res) => {
  try {
    const ticketId = Number(req.params.ticketId);
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);
    const { resolution_summary } = req.body;

    if (roleId !== 2) {
      return res.status(403).json({
        message: "Only IT Specialists can resolve tickets."
      });
    }

    if (!resolution_summary || !resolution_summary.trim()) {
      return res.status(400).json({
        message: "Please explain how the issue was resolved."
      });
    }

    const assignment = await pool.query(
      `SELECT assignment_id
       FROM public.ticket_assignments
       WHERE ticket_id = $1
         AND assigned_to = $2
         AND assignment_status = 'Assigned'
         AND unassigned_at IS NULL`,
      [ticketId, userId]
    );

    if (assignment.rows.length === 0) {
      return res.status(403).json({
        message: "This ticket is not assigned to you."
      });
    }

    const result = await pool.query(
      `UPDATE public.tickets
       SET status = 'Resolved',
           resolution_summary = $1,
           resolved_by = $2,
           resolved_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE ticket_id = $3
         AND status = 'In Progress'
       RETURNING ticket_id, status, resolution_summary`,
      [resolution_summary.trim(), userId, ticketId]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({
        message: "Only In Progress tickets can be resolved."
      });
    }

    await pool.query(
      `INSERT INTO public.ticket_history
       (ticket_id, changed_by, action, old_value, new_value, change_details)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        ticketId,
        userId,
        "Resolve Ticket",
        "In Progress",
        "Resolved",
        resolution_summary.trim()
      ]
    );

    res.json({
      success: true,
      message: "Ticket resolved successfully.",
      ticket: result.rows[0]
    });

  } catch (error) {
    console.error("Resolve ticket error:", error.message);

    res.status(500).json({
      message: "Unable to resolve ticket.",
      error: error.message
    });
  }
});
// Requester confirms resolution and closes ticket
app.patch("/api/tickets/:ticketId/confirm-resolution", authenticateToken, async (req, res) => {
  try {
    const ticketId = Number(req.params.ticketId);
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);

    if (roleId !== 3) {
      return res.status(403).json({
        message: "Only Branch Users can confirm resolution."
      });
    }

    const ticket = await pool.query(
      `SELECT ticket_id, branch_id, status
       FROM public.tickets
       WHERE ticket_id = $1`,
      [ticketId]
    );

    if (ticket.rows.length === 0) {
      return res.status(404).json({ message: "Ticket not found." });
    }

    const user = await pool.query(
      `SELECT branch_id
       FROM public.users
       WHERE id = $1`,
      [userId]
    );

    if (
      !user.rows[0]?.branch_id ||
      Number(user.rows[0].branch_id) !== Number(ticket.rows[0].branch_id)
    ) {
      return res.status(403).json({
        message: "You cannot confirm this ticket."
      });
    }

    const result = await pool.query(
      `UPDATE public.tickets
       SET status = 'Closed',
           closed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE ticket_id = $1
         AND status = 'Resolved'
       RETURNING ticket_id, status`,
      [ticketId]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({
        message: "Only Resolved tickets can be closed."
      });
    }

    await pool.query(
      `INSERT INTO public.ticket_history
       (ticket_id, changed_by, action, old_value, new_value, change_details)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        ticketId,
        userId,
        "Confirm Resolution",
        "Resolved",
        "Closed",
        "Requester confirmed the resolution."
      ]
    );

    res.json({
      success: true,
      message: "Ticket closed successfully.",
      ticket: result.rows[0]
    });

  } catch (error) {
    console.error("Confirm resolution error:", error.message);
    res.status(500).json({
      message: "Unable to close ticket."
    });
  }
});
// Reopen a closed ticket
app.patch("/api/tickets/:ticketId/reopen", authenticateToken, async (req, res) => {
  try {
    const ticketId = Number(req.params.ticketId);
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);
    const { reason } = req.body;

    if (![1, 3].includes(roleId)) {
      return res.status(403).json({
        message: "You are not authorized to reopen tickets."
      });
    }

    if (!reason || !reason.trim()) {
      return res.status(400).json({
        message: "Please provide a reason for reopening."
      });
    }

    const ticket = await pool.query(
      `SELECT ticket_id, branch_id, status
       FROM public.tickets
       WHERE ticket_id = $1`,
      [ticketId]
    );

    if (ticket.rows.length === 0) {
      return res.status(404).json({
        message: "Ticket not found."
      });
    }

    // Branch User can reopen only tickets from their own branch
    if (roleId === 3) {
      const user = await pool.query(
        "SELECT branch_id FROM public.users WHERE id = $1",
        [userId]
      );

      if (
        !user.rows[0]?.branch_id ||
        Number(user.rows[0].branch_id) !== Number(ticket.rows[0].branch_id)
      ) {
        return res.status(403).json({
          message: "You cannot reopen this ticket."
        });
      }
    }

    const result = await pool.query(
      `UPDATE public.tickets
       SET status = 'In Progress',
           closed_at = NULL,
           updated_at = CURRENT_TIMESTAMP
       WHERE ticket_id = $1
         AND status = 'Closed'
       RETURNING ticket_id, status`,
      [ticketId]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({
        message: "Only Closed tickets can be reopened."
      });
    }

    await pool.query(
      `INSERT INTO public.ticket_history
       (ticket_id, changed_by, action, old_value, new_value, change_details)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        ticketId,
        userId,
        "Reopen Ticket",
        "Closed",
        "In Progress",
        reason.trim()
      ]
    );

    res.json({
      success: true,
      message: "Ticket reopened successfully.",
      ticket: result.rows[0]
    });

  } catch (error) {
    console.error("Reopen ticket error:", error.message);

    res.status(500).json({
      message: "Unable to reopen ticket."
    });
  }
});
// Get ticket history
app.get("/api/tickets/:ticketId/comments", authenticateToken, async (req, res) => {
  try {
    const ticketId = Number(req.params.ticketId);
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);

    const access = await pool.query(
      `SELECT t.ticket_id
       FROM public.tickets t
       WHERE t.ticket_id = $1
       AND (
         $2 = 1
         OR (
           $2 = 2 AND EXISTS (
             SELECT 1 FROM public.user_branches ub
             WHERE ub.user_id = $3
             AND ub.branch_id = t.branch_id
           )
         )
         OR (
           $2 = 3 AND EXISTS (
             SELECT 1 FROM public.users u
             WHERE u.id = $3
             AND u.branch_id = t.branch_id
           )
         )
       )`,
      [ticketId, roleId, userId]
    );

    if (access.rows.length === 0) {
      return res.status(403).json({
        message: "You are not authorized to view this conversation."
      });
    }

    const showInternal = roleId === 1 || roleId === 2;

    const result = await pool.query(
      `SELECT
         tc.comment_id,
         tc.ticket_id,
         tc.user_id,
         u.full_name,
         tc.comment_text,
         tc.is_internal,
         tc.created_at
       FROM public.ticket_comments tc
       LEFT JOIN public.users u ON u.id = tc.user_id
       WHERE tc.ticket_id = $1
         AND ($2 = TRUE OR tc.is_internal = FALSE)
       ORDER BY tc.created_at ASC`,
      [ticketId, showInternal]
    );

    res.json({
      success: true,
      comments: result.rows
    });

  } catch (error) {
    console.error("Get ticket comments error:", error.message);
    res.status(500).json({
      message: "Unable to retrieve replies."
    });
  }
});

app.get("/api/tickets/:ticketId/history", authenticateToken, async (req, res) => {
  try {
    const ticketId = Number(req.params.ticketId);
    const userId = Number(req.user.id);
    const roleId = Number(req.user.role_id);

    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      return res.status(400).json({
        message: "Invalid ticket ID."
      });
    }

    const access = await pool.query(
      `SELECT t.ticket_id
       FROM public.tickets t
       WHERE t.ticket_id = $1
       AND (
         $2 = 1
         OR (
           $2 = 2 AND EXISTS (
             SELECT 1 FROM public.user_branches ub
             WHERE ub.user_id = $3
             AND ub.branch_id = t.branch_id
           )
         )
         OR (
           $2 = 3 AND EXISTS (
             SELECT 1 FROM public.users u
             WHERE u.id = $3
             AND u.branch_id = t.branch_id
           )
         )
       )`,
      [ticketId, roleId, userId]
    );

    if (access.rows.length === 0) {
      return res.status(403).json({
        message: "You are not authorized to view this ticket history."
      });
    }

    const result = await pool.query(
      `SELECT
         th.history_id,
         th.ticket_id,
         th.changed_by,
         u.full_name,
         th.action,
         th.old_value,
         th.new_value,
         th.change_details,
         th.created_at
       FROM public.ticket_history th
       LEFT JOIN public.users u ON u.id = th.changed_by
       WHERE th.ticket_id = $1
       ORDER BY th.created_at ASC`,
      [ticketId]
    );

    res.json({
      success: true,
      history: result.rows
    });

  } catch (error) {
    console.error("Get ticket history error:", error.message);

    res.status(500).json({
      message: "Unable to retrieve ticket history."
    });
  }
});

// Start server — keep this at the bottom
const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`Helpdesk server running on port ${PORT}`);
});

