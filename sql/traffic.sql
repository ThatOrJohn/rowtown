-- Rowtown traffic query.
--
-- Returns one JSON document of what the database has been busy with: the statements pg_stat_statements has counted
-- (normalized, with $1 for each constant), how often each ran and for how long. Statistics only, never row data.
-- Needs the pg_stat_statements extension: on by default on Supabase, Neon and RDS; elsewhere add it to
-- shared_preload_libraries and run CREATE EXTENSION pg_stat_statements. Postgres 14 or later.
-- The output matches the TrafficSnapshot type in src/traffic/snapshot.ts.
--
--   psql "$DATABASE_URL" -XAtf sql/traffic.sql > traffic.json
--
-- Run it twice, a few minutes apart, and paste both: Rowtown draws what happened between them.

select json_build_object(
  'version', 1,
  'kind', 'traffic',
  'database', current_database(),
  'sampledAt', now(),
  'since', (select stats_reset from pg_stat_statements_info),
  'statements', coalesce((
    select json_agg(s order by s."totalMs" desc)
    from (
      select queryid::text as id,
             left(min(query), 2000) as query,
             sum(calls) as calls,
             round(sum(total_exec_time)::numeric, 3) as "totalMs",
             sum(rows) as rows
      from pg_stat_statements
      where dbid = (select oid from pg_database where datname = current_database())
        and calls > 0
        -- Statements that move no rows through the city: transactions, settings, DDL, maintenance.
        and query !~* '^\s*(begin|commit|rollback|start|end|abort|set|show|reset|savepoint|release|deallocate|discard|prepare|execute|listen|notify|unlisten|vacuum|analyze|checkpoint|explain|create|alter|drop|grant|revoke|comment|truncate|lock|do|refresh)\M'
        -- Tools reading the system catalogs (this query, Rowtown's catalog query, a SQL client's sidebar).
        and query !~* '\m(pg_stat_|pg_class\M|pg_namespace\M|pg_attribute\M|pg_type\M|pg_proc\M|pg_settings\M|pg_index\M|pg_constraint\M)|\m(pg_catalog|information_schema)\.'
      group by queryid
      order by sum(total_exec_time) desc
      limit 200
    ) s
  ), '[]')
) as traffic;
