-- Custom migration: drizzle-kit does not emit CREATE EXTENSION. Needs the pgvector image (pgvector/pgvector:pg16).
CREATE EXTENSION IF NOT EXISTS vector;
