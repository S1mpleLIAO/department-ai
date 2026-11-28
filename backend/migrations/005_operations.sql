CREATE FUNCTION ops_b200_parts() RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_agg(label || CASE WHEN qty > 1 THEN ' ' || n ELSE '' END || ' · ' || model ORDER BY pos,n)
 FROM (VALUES (1,'机箱','10U X14DBG-DAP',1),(2,'GPU 底板','HGX B200',1),
 (3,'GPU','B200 180GB',8),(4,'CPU','6960P',2),(5,'内存','128GB DDR5-6400',24),
 (6,'U.2 SSD','PM9A3 3.8TB',8),(7,'M.2 SSD','PM9A3 960GB',2),
 (8,'CX7','单口 400G',8),(9,'DPU','BlueField-3 BF3220',1),(10,'TPM','TPM 2.0',1),
 (11,'导风罩','Mylar 8U/10U',1),(12,'挡板','全高空挡板',1),(13,'供电线缆','MicroHi 60cm',1))
 AS specs(pos,label,model,qty) CROSS JOIN LATERAL generate_series(1,qty) n
$$;
CREATE TABLE ops_nodes (
 space_id text NOT NULL DEFAULT current_setting('department.space') REFERENCES spaces(id),
 id uuid NOT NULL DEFAULT gen_random_uuid(), site text NOT NULL, name text NOT NULL,
 parts jsonb NOT NULL DEFAULT ops_b200_parts(), revision integer NOT NULL DEFAULT 1,
 PRIMARY KEY(space_id,id), UNIQUE(space_id,site,name)
);
INSERT INTO ops_nodes(space_id,site,name) SELECT 'zkxk','济南算力中心','Node '||n
 FROM generate_series(1,16) n WHERE n<>5;
CREATE TABLE ops_tickets (
 space_id text NOT NULL DEFAULT current_setting('department.space') REFERENCES spaces(id),
 id uuid NOT NULL DEFAULT gen_random_uuid(), node_id uuid NOT NULL, title text NOT NULL,
 parts jsonb NOT NULL, discovered timestamptz NOT NULL, owner_name text NOT NULL, next_step text NOT NULL,
 status text NOT NULL DEFAULT '处理中' CHECK(status IN ('处理中','待归档','已归档')),
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(space_id,id),
 FOREIGN KEY(space_id,node_id) REFERENCES ops_nodes(space_id,id)
);
CREATE TABLE ops_steps (
 space_id text NOT NULL DEFAULT current_setting('department.space'), id uuid NOT NULL DEFAULT gen_random_uuid(),
 ticket_id uuid NOT NULL, kind text NOT NULL, body text NOT NULL, operator text NOT NULL,
 actor_id text NOT NULL REFERENCES users(id) DEFAULT current_setting('department.user'),
 performed timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), files jsonb NOT NULL DEFAULT '[]',
 PRIMARY KEY(space_id,id), FOREIGN KEY(space_id,ticket_id) REFERENCES ops_tickets(space_id,id)
);
CREATE INDEX ops_steps_ticket ON ops_steps(space_id,ticket_id,created_at);
CREATE TABLE ops_materials (
 space_id text NOT NULL DEFAULT current_setting('department.space') REFERENCES spaces(id),
 id uuid NOT NULL DEFAULT gen_random_uuid(), name text NOT NULL, measure text NOT NULL,
 tracked boolean NOT NULL, note text NOT NULL, PRIMARY KEY(space_id,id)
);
CREATE UNIQUE INDEX ops_material_name ON ops_materials(space_id,lower(name));
CREATE TABLE ops_units (
 space_id text NOT NULL DEFAULT current_setting('department.space'), id uuid NOT NULL DEFAULT gen_random_uuid(),
 material_id uuid NOT NULL, serial text NOT NULL DEFAULT '', vendor text NOT NULL DEFAULT '', warranty_end date,
 state text NOT NULL CHECK(state IN ('可用','待核实','故障','送修中','已领用','已移出')),
 revision integer NOT NULL DEFAULT 1,
 PRIMARY KEY(space_id,id), UNIQUE(space_id,material_id,id),
 FOREIGN KEY(space_id,material_id) REFERENCES ops_materials(space_id,id)
);
CREATE UNIQUE INDEX ops_known_sn ON ops_units(space_id,material_id,lower(serial)) WHERE serial<>'';
CREATE TABLE ops_movements (
 space_id text NOT NULL DEFAULT current_setting('department.space'), id uuid NOT NULL, material_id uuid NOT NULL,
 kind text NOT NULL, qty integer NOT NULL CHECK(qty>0), source text NOT NULL, destination text NOT NULL,
 unit_id uuid, returned_unit_id uuid, ticket_id uuid, original_id uuid, reversal_of uuid,
 recipient text NOT NULL, note text NOT NULL, actor_id text NOT NULL REFERENCES users(id) DEFAULT current_setting('department.user'),
 balance_after bigint NOT NULL CHECK(balance_after>=0), payload_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(space_id,id), UNIQUE(space_id,material_id,id),
 FOREIGN KEY(space_id,material_id) REFERENCES ops_materials(space_id,id),
 FOREIGN KEY(space_id,material_id,unit_id) REFERENCES ops_units(space_id,material_id,id),
 FOREIGN KEY(space_id,material_id,returned_unit_id) REFERENCES ops_units(space_id,material_id,id),
 FOREIGN KEY(space_id,ticket_id) REFERENCES ops_tickets(space_id,id),
 FOREIGN KEY(space_id,material_id,original_id) REFERENCES ops_movements(space_id,material_id,id),
 FOREIGN KEY(space_id,material_id,reversal_of) REFERENCES ops_movements(space_id,material_id,id),
 UNIQUE(space_id,reversal_of)
);
CREATE INDEX ops_movements_material ON ops_movements(space_id,material_id,created_at DESC);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['ops_nodes','ops_tickets','ops_steps','ops_materials','ops_units','ops_movements'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY ops_scope ON %I USING (space_id=current_setting(''department.space'',true)) WITH CHECK (space_id=current_setting(''department.space'',true))',t);
 END LOOP;
END $$;
