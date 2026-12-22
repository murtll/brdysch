-- The cloze widget was renamed to fill-gaps; older rows keep their data, only the kind moves.
UPDATE elements SET kind = 'fill-gaps' WHERE kind = 'cloze';
UPDATE widget_responses
   SET payload = jsonb_set(payload, '{kind}', '"fill-gaps"')
 WHERE payload->>'kind' = 'cloze';
