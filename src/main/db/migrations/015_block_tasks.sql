-- P109 (2026-12-04): one row per task of a block's answer (P105 stores them joined by ' + '), for viewing the data.
-- A view, so it's always the answer as saved and nothing has to keep it in step. Split like splitTasks() in
-- src/core/tasks.ts: on ' + ', trimmed, empty pieces dropped. Leaves out deleted blocks, blocks not accounted for and
-- breaks with no answer of their own ('Break'). No duration: time isn't divided between tasks.
-- A later migration that drops or renames a sessions column used here must DROP VIEW block_tasks first and recreate it.
CREATE VIEW block_tasks AS
WITH RECURSIVE split(block_id, pos, task, rest) AS (
  SELECT id, 0, NULL, name || ' + ' FROM sessions
   WHERE deleted_ms IS NULL AND name IS NOT NULL AND NOT (kind = 'break' AND name = 'Break')
  UNION ALL
  SELECT block_id, pos + 1, trim(substr(rest, 1, instr(rest, ' + ') - 1)), substr(rest, instr(rest, ' + ') + 3)
    FROM split WHERE rest <> ''
)
SELECT s.block_id,
       ROW_NUMBER() OVER (PARTITION BY s.block_id ORDER BY s.pos) AS task_no,
       s.task,
       b.started_ms,
       b.ended_ms
  FROM split s JOIN sessions b ON b.id = s.block_id
 WHERE s.task IS NOT NULL AND s.task <> '';
