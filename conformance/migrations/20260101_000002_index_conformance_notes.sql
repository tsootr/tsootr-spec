-- tsootr:no-transaction
-- tsootr:up
create index concurrently conformance_notes_body on conformance_notes (body);

-- tsootr:down
drop index concurrently conformance_notes_body;
