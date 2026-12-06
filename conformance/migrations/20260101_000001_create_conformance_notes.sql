-- CRLF line endings, trailing spaces and blank lines: the checksum ignores them (RFC 0005 section 4).
-- tsootr:up

create table conformance_notes (   
  id   bigint generated always as identity primary key,
  body text not null	
);


-- tsootr:down
drop table conformance_notes;
