# Postgres Read Replicas with Prisma and Nginx

This project demonstrates how to scale a PostgreSQL database using read replicas, and how to route traffic using Nginx and Prisma ORM in a Node.js application.

## Architecture

- **Primary Database (Port 5435):** Handles all write operations (`INSERT`, `UPDATE`, `DELETE`).
- **Replica 1 (Port 5433) & Replica 2 (Port 5434):** Read-only replicas that sync data from the primary.
- **Nginx Load Balancer (Port 5436):** Acts as a TCP proxy (`stream` module) to load balance read queries across the replicas using round-robin.
- **Prisma ORM:** Configured with `@prisma/extension-read-replicas` to automatically route reads to the Nginx load balancer and writes to the primary database.

## Setup Instructions

1. **Install Dependencies:**
   ```bash
   npm install
   ```

2. **Start the Infrastructure:**
   Use Docker Compose to spin up the primary database, the two replicas, and the Nginx load balancer.
   ```bash
   docker compose up -d
   ```

3. **Run the Node.js Server:**
   ```bash
   node index.js
   ```
   The server will start on `http://localhost:3000`.

## API Endpoints

### `POST /users`
Creates a new user. 
- **Routing:** Handled by the Primary Database.

### `GET /users`
Fetches all users.
- **Routing:** Handled by the Nginx Load Balancer, which routes the query to either Replica 1 or Replica 2.

### `GET /users/all`
Fetches users by explicitly querying the Primary, Replica 1, and Replica 2 directly to verify that data is replicating properly across all nodes.
