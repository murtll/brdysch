-- Remove legacy canvas vocab widget elements now superseded by the per-user board notebook.
DELETE FROM elements WHERE kind = 'vocab';
