-- Rowtown catalog query.
--
-- Returns one JSON document describing the shape of the database: tables, columns, indexes, foreign keys
-- and planner statistics (with index use, dead rows and vacuums, for the health inspector). It reads system
-- catalogs and statistics views only, never row data.
-- Needs Postgres 14 or later (extended statistics on expressions).
-- The output matches the Catalog type in src/catalog/types.ts.
--
--   psql "$DATABASE_URL" -XAtf sql/catalog.sql > catalog.json

with rels as (
  select c.oid,
         n.nspname as schema,
         c.relname as name,
         c.relkind,
         greatest(c.reltuples, 0)::bigint as rows,          -- reltuples is -1 until the first ANALYZE
         pg_total_relation_size(c.oid) as bytes,
         coalesce(pg_relation_size(nullif(c.reltoastrelid, 0)), 0) as toast_bytes,   -- TOAST heap only: its index is never empty
         c.reltuples >= 0 as analyzed,
         c.relrowsecurity as rls
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm')
    and not c.relispartition
    and n.nspname not in ('pg_catalog', 'information_schema')
    and n.nspname not like 'pg\_toast%'
    and n.nspname not like 'pg\_temp%'
),
fks as (
  select con.conname,
         con.conrelid,
         con.conkey,
         con.confrelid,
         con.confkey
  from pg_constraint con
  where con.contype = 'f'
    and con.conparentid = 0                                  -- skip per-partition copies
    and con.conrelid in (select oid from rels)
)
select json_build_object(
  'version', 1,
  'database', current_database(),
  'generatedAt', now(),
  'statsSince', (select stats_reset from pg_stat_database where datname = current_database()),
  'tables', coalesce((
    select json_agg(json_build_object(
      'schema', r.schema,
      'name', r.name,
      'kind', case r.relkind when 'r' then 'table' when 'p' then 'partitioned' when 'v' then 'view' else 'matview' end,
      'rows', r.rows,
      'bytes', r.bytes,
      'toastBytes', r.toast_bytes,
      'rls', r.rls,
      'partitions', (select count(*) from pg_inherits i where i.inhparent = r.oid),
      'triggers', (select count(*) from pg_trigger t where t.tgrelid = r.oid and not t.tgisinternal),
      'columns', coalesce((
        select json_agg(json_build_object(
          'name', a.attname,
          'type', format_type(a.atttypid, a.atttypmod),
          'notNull', a.attnotnull
        ) order by a.attnum)
        from pg_attribute a
        where a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
      ), '[]'),
      'indexes', coalesce((
        select json_agg(json_build_object(
          'name', ic.relname,
          'columns', coalesce((
            select json_agg(a.attname order by k.ord)
            from unnest(ix.indkey::int2[]) with ordinality k(attnum, ord)
            join pg_attribute a on a.attrelid = ix.indrelid and a.attnum = k.attnum
            where k.ord <= ix.indnkeyatts                    -- key columns only, not INCLUDE
          ), '[]'),
          'unique', ix.indisunique,
          'primary', ix.indisprimary,
          'expression', ix.indexprs is not null,
          'partial', ix.indpred is not null,
          'scans', (select si.idx_scan from pg_stat_user_indexes si where si.indexrelid = ix.indexrelid),
          'bytes', pg_relation_size(ix.indexrelid)
        ) order by ic.relname)
        from pg_index ix
        join pg_class ic on ic.oid = ix.indexrelid
        where ix.indrelid = r.oid
      ), '[]'),
      'statistics', coalesce((
        select json_agg(json_build_object(
          'name', x.stxname,
          'columns', coalesce((
            select json_agg(a.attname order by k.ord)
            from unnest(x.stxkeys::int2[]) with ordinality k(attnum, ord)
            join pg_attribute a on a.attrelid = x.stxrelid and a.attnum = k.attnum
          ), '[]'),
          'expressions', to_json(coalesce(pg_get_statisticsobjdef_expressions(x.oid), '{}'::text[])),
          'kinds', (
            select json_agg(case k when 'd' then 'ndistinct' when 'f' then 'dependencies' when 'm' then 'mcv' else 'expressions' end)
            from unnest(x.stxkind) k
          )
        ) order by x.stxname)
        from pg_statistic_ext x
        where x.stxrelid = r.oid
      ), '[]'),
      'seqScans', s.seq_scan,
      'idxScans', s.idx_scan,
      'deadRows', s.n_dead_tup,
      'lastVacuum', greatest(s.last_vacuum, s.last_autovacuum),
      'analyzed', r.analyzed
    ) order by r.schema, r.name)
    from rels r
    left join pg_stat_user_tables s on s.relid = r.oid
  ), '[]'),
  'foreignKeys', coalesce((
    select json_agg(json_build_object(
      'name', f.conname,
      'from', json_build_object(
        'schema', fn.nspname,
        'table', fc.relname,
        'columns', (select json_agg(a.attname order by k.ord)
                    from unnest(f.conkey) with ordinality k(attnum, ord)
                    join pg_attribute a on a.attrelid = f.conrelid and a.attnum = k.attnum)
      ),
      'to', json_build_object(
        'schema', tn.nspname,
        'table', tc.relname,
        'columns', (select json_agg(a.attname order by k.ord)
                    from unnest(f.confkey) with ordinality k(attnum, ord)
                    join pg_attribute a on a.attrelid = f.confrelid and a.attnum = k.attnum)
      )
    ) order by fn.nspname, fc.relname, f.conname)
    from fks f
    join pg_class fc on fc.oid = f.conrelid
    join pg_namespace fn on fn.oid = fc.relnamespace
    join pg_class tc on tc.oid = f.confrelid
    join pg_namespace tn on tn.oid = tc.relnamespace
  ), '[]')
) as catalog;
