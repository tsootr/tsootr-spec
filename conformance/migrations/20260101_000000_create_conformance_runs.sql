-- Every run of a reference job (RFC 0006 conformance): the suite counts them.
-- tsootr:up
create table conformance_runs (
  id      bigint generated always as identity primary key,
  run_id  text not null,
  job     text not null,
  attempt integer not null,
  ran_at  timestamptz not null default clock_timestamp()
);
create index conformance_runs_run on conformance_runs (run_id);

-- tsootr:down
drop table conformance_runs;
