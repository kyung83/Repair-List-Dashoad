-- A work order belongs to the physical component assignment that created it.
ALTER TABLE tuneup_repair_cycles ADD COLUMN assignment_at TEXT;

-- Structured cycle keys already contain the assignment. For older keys, only
-- infer it when the current assignment demonstrably predates the work order.
-- Ambiguous older cycles remain NULL and require management review.
UPDATE tuneup_repair_cycles
SET assignment_at=COALESCE(
 (SELECT s.assignment_at FROM tuneup_service_completions s
  WHERE s.repair_id=tuneup_repair_cycles.repair_id),
 CASE WHEN json_valid(baseline_key) THEN
  CASE WHEN json_type(baseline_key)='array' AND json_array_length(baseline_key)>=3
       AND json_type(baseline_key,'$[0]')='text'
   THEN json_extract(baseline_key,'$[0]') END
 END,
 (SELECT a.assigned_at
  FROM equipment_tuneup_components a
  JOIN tuneup_component_rules r ON r.group_id=a.group_id
  WHERE a.equipment_id=tuneup_repair_cycles.equipment_id
    AND r.id=tuneup_repair_cycles.rule_id
    AND CASE WHEN json_valid(tuneup_repair_cycles.baseline_key)
      THEN json_type(tuneup_repair_cycles.baseline_key)='array'
       AND json_array_length(tuneup_repair_cycles.baseline_key)=2
      ELSE 0 END
    AND julianday(substr(a.assigned_at,1,23))<=julianday(tuneup_repair_cycles.created_at)
    AND NOT EXISTS(
     SELECT 1 FROM tuneup_component_assignment_history h
     WHERE h.equipment_id=a.equipment_id AND h.kind=a.kind
       AND h.old_group_id IS NOT NULL AND h.old_group_id<>h.new_group_id
       AND julianday(h.changed_at)>=julianday(tuneup_repair_cycles.created_at)
    )
    AND NOT EXISTS(
     SELECT 1 FROM tuneup_component_replacements p
     WHERE p.equipment_id=a.equipment_id AND p.kind=a.kind
       AND julianday(p.recorded_at)>=julianday(tuneup_repair_cycles.created_at)
    )
 )
);

CREATE TRIGGER tuneup_cycle_requires_assignment
BEFORE INSERT ON tuneup_repair_cycles
WHEN NEW.assignment_at IS NULL OR NOT EXISTS(
 SELECT 1 FROM equipment_tuneup_components a
 JOIN tuneup_component_rules r ON r.group_id=a.group_id
 WHERE a.equipment_id=NEW.equipment_id AND r.id=NEW.rule_id
   AND a.assigned_at=NEW.assignment_at
)
BEGIN
 SELECT RAISE(ABORT,'Tune-up component assignment changed; refresh before creating work.');
END;

-- This also protects the physical-replacement trigger: a concurrent work-order
-- insert and a replacement cannot both succeed against the old component.
CREATE TRIGGER tuneup_assignment_requires_resolved_work
BEFORE UPDATE OF group_id,assigned_at ON equipment_tuneup_components
WHEN (NEW.group_id<>OLD.group_id OR NEW.assigned_at<>OLD.assigned_at)
 AND EXISTS(
  SELECT 1 FROM tuneup_repair_cycles c
  JOIN tuneup_component_rules r ON r.id=c.rule_id
  JOIN tuneup_component_groups g ON g.id=r.group_id
  JOIN repairs p ON p.id=c.repair_id AND p.equipment_id=c.equipment_id
  WHERE c.equipment_id=OLD.equipment_id AND g.kind=OLD.kind
    AND lower(p.status) NOT LIKE '%complete%'
    AND lower(p.status) NOT LIKE '%cancel%'
 )
BEGIN
 SELECT RAISE(ABORT,'Resolve outstanding linked tune-up repairs before changing this component.');
END;

DROP TRIGGER tuneup_record_completed_service;
CREATE TRIGGER tuneup_record_completed_service
AFTER UPDATE OF status ON repairs
WHEN NEW.status='Completed' AND OLD.status<>'Completed' AND NEW.source='tuneup'
BEGIN
 -- Validate on every completion, including a reopened work order which already
 -- has a history record. That record must never bypass the assignment check.
 SELECT CASE WHEN NOT EXISTS(
  SELECT 1 FROM tuneup_completion_intents i
  JOIN tuneup_repair_cycles c ON c.repair_id=i.repair_id
   AND c.equipment_id=i.equipment_id AND c.rule_id=i.rule_id
   AND c.assignment_at=i.assignment_at
  JOIN tuneup_component_rules r ON r.id=c.rule_id
  JOIN equipment_tuneup_components a ON a.equipment_id=c.equipment_id
   AND a.group_id=r.group_id AND a.assigned_at=c.assignment_at
  WHERE i.repair_id=NEW.id AND i.equipment_id=NEW.equipment_id
 ) THEN RAISE(ABORT,'Tune-up completion requires verified service date, mileage and original component assignment') END;

 INSERT INTO tuneup_service_completions(repair_id,equipment_id,rule_id,assignment_at,service_date,mileage,completed_by)
 SELECT i.repair_id,i.equipment_id,i.rule_id,i.assignment_at,i.service_date,i.mileage,i.completed_by
 FROM tuneup_completion_intents i WHERE i.repair_id=NEW.id
 ON CONFLICT(repair_id) DO NOTHING;
 DELETE FROM tuneup_completion_intents WHERE repair_id=NEW.id;
END;
