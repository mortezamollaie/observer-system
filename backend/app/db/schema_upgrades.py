"""Idempotent schema upgrades applied at API startup.

Observer has no migration tool: create_all() creates missing tables and these
statements bring existing databases up to the current models (new columns,
indexes and data backfills). Every statement must be safe to run on every start.
Statements run in order; each tuple is applied in its own transaction.
"""

from sqlalchemy import text
from sqlalchemy.engine import Engine

import app.db.models  # noqa: F401  (registers every table on Base.metadata)
from app.db.base import Base

RECENT_UPGRADES = (
    "ALTER TABLE server_command_projects ADD COLUMN IF NOT EXISTS folder_id INTEGER REFERENCES server_command_folders(id) ON DELETE SET NULL",
    "CREATE INDEX IF NOT EXISTS ix_server_command_projects_folder_id ON server_command_projects (folder_id)",
    "ALTER TABLE server_commands ALTER COLUMN timeout_seconds SET DEFAULT 1200",
    "ALTER TABLE reference_projects ALTER COLUMN logo_filename DROP NOT NULL",
    "ALTER TABLE reference_project_sources ADD COLUMN IF NOT EXISTS location_type VARCHAR(20) NOT NULL DEFAULT 'server'",
    "ALTER TABLE reference_project_sources ADD COLUMN IF NOT EXISTS external_title VARCHAR(160)",
    "ALTER TABLE reference_project_sources ADD COLUMN IF NOT EXISTS external_ip VARCHAR(45)",
    "ALTER TABLE reference_project_sources ADD COLUMN IF NOT EXISTS location_text VARCHAR(200)",
    "ALTER TABLE reference_project_sources ADD COLUMN IF NOT EXISTS repository_url VARCHAR(500)",
)

# Compatibility upgrades for databases created by earlier versions.
LEGACY_UPGRADES = (
    # Preserve delivery history while allowing an archived rule to be recreated.
    "ALTER TABLE auto_deployment_projects "
    "DROP CONSTRAINT IF EXISTS uq_auto_deployment_repo_branch_event",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_auto_deployment_repo_branch_event "
    "ON auto_deployment_projects (provider, repository_url, branch, trigger_event) "
    "WHERE is_archived = false",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name VARCHAR(120) NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS feature_permissions JSON NOT NULL DEFAULT '{\"commands\": false, \"deployments\": false, \"containers\": false}'",
    "ALTER TABLE users ALTER COLUMN feature_permissions SET DEFAULT '{\"commands\": [], \"deployments\": [], \"containers\": []}'",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE s3_accounts ADD COLUMN IF NOT EXISTS access_key_id_encrypted VARCHAR(1024) NOT NULL DEFAULT ''",
    "ALTER TABLE s3_accounts ADD COLUMN IF NOT EXISTS secret_access_key_encrypted VARCHAR(1024) NOT NULL DEFAULT ''",
    "ALTER TABLE projects ADD COLUMN IF NOT EXISTS storage_bucket_id INTEGER UNIQUE",
    "ALTER TABLE projects ADD COLUMN IF NOT EXISTS max_backup_age_hours INTEGER NOT NULL DEFAULT 24",
    "ALTER TABLE projects ADD COLUMN IF NOT EXISTS retention_days INTEGER",
    "ALTER TABLE projects ADD COLUMN IF NOT EXISTS last_alert_health VARCHAR(20) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS server_id INTEGER REFERENCES monitored_servers(id) ON DELETE SET NULL",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL",
    "CREATE INDEX IF NOT EXISTS ix_project_pool_build_folders_created_by_user_id ON project_pool_build_folders (created_by_user_id)",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS build_started_at TIMESTAMPTZ",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS branch_name VARCHAR(255) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS commit_sha VARCHAR(64) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS pulled_at TIMESTAMPTZ",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS pull_status VARCHAR(16) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS pull_log TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS pull_attempted_at TIMESTAMPTZ",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS detected_ports JSON NOT NULL DEFAULT '[]'",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS ports_checked_at TIMESTAMPTZ",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS port_scan_warning VARCHAR(500) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS commands_text TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS command_steps JSON NOT NULL DEFAULT '[]'",
    """
            UPDATE project_pool_build_folders
            SET command_steps = jsonb_build_array(jsonb_build_object(
                'id', 'legacy-' || id::text,
                'name', 'Saved commands',
                'command_text', commands_text,
                'timeout_seconds', 1200
            ))::json
            WHERE command_steps::jsonb = '[]'::jsonb AND btrim(commands_text) <> ''
        """,
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS commands_last_status VARCHAR(16) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS commands_last_operation VARCHAR(16) NOT NULL DEFAULT 'commands'",
    "ALTER TABLE project_pool_command_runs ADD COLUMN IF NOT EXISTS operation VARCHAR(16) NOT NULL DEFAULT 'commands'",
    "ALTER TABLE project_pool_command_runs ADD COLUMN IF NOT EXISTS deployment_method VARCHAR(16) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS commands_last_exit_code INTEGER",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS commands_last_output TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS commands_last_run_at TIMESTAMPTZ",
    """
            INSERT INTO project_pool_command_runs
                (build_folder_id, created_by_user_id, commands, status, exit_code, output, created_at, operation, deployment_method)
            SELECT folder.id, folder.created_by_user_id, folder.commands_text,
                   folder.commands_last_status, folder.commands_last_exit_code,
                   folder.commands_last_output, folder.commands_last_run_at, 'commands', ''
            FROM project_pool_build_folders AS folder
            WHERE folder.commands_last_status IN ('success', 'failed')
              AND folder.commands_last_run_at IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1 FROM project_pool_command_runs AS run
                  WHERE run.build_folder_id = folder.id
                    AND run.created_at = folder.commands_last_run_at
              )
        """,
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS env_source_file VARCHAR(255) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS env_confirmed_at TIMESTAMPTZ",
    "ALTER TABLE project_pool_build_folders ADD COLUMN IF NOT EXISTS repository_access_checked_at TIMESTAMPTZ",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS binding_status VARCHAR(32) NOT NULL DEFAULT 'unchecked'",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS observed_ips JSON NOT NULL DEFAULT '[]'",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS binding_error VARCHAR(500) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS binding_checked_at TIMESTAMPTZ",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS project_build_folder_id INTEGER REFERENCES project_pool_build_folders(id) ON DELETE SET NULL",
    "CREATE INDEX IF NOT EXISTS ix_project_pool_domains_project_build_folder_id ON project_pool_domains (project_build_folder_id)",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS project_port INTEGER",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS nginx_status VARCHAR(24) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS nginx_url VARCHAR(1000) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS nginx_error VARCHAR(2000) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS nginx_log TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_domains ADD COLUMN IF NOT EXISTS nginx_updated_at TIMESTAMPTZ",
    "CREATE INDEX IF NOT EXISTS ix_project_pool_domains_server_id ON project_pool_domains (server_id)",
    "ALTER TABLE project_pool_profiles ADD COLUMN IF NOT EXISTS dockerfile_path VARCHAR(500) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_profiles ADD COLUMN IF NOT EXISTS build_context VARCHAR(500) NOT NULL DEFAULT '.'",
    "ALTER TABLE project_pool_profiles ADD COLUMN IF NOT EXISTS uses_database BOOLEAN NOT NULL DEFAULT TRUE",
    "ALTER TABLE project_pool_profiles ADD COLUMN IF NOT EXISTS database_name VARCHAR(63) NOT NULL DEFAULT 'observer'",
    "ALTER TABLE project_pool_profiles ADD COLUMN IF NOT EXISTS database_user VARCHAR(63) NOT NULL DEFAULT 'observer'",
    "ALTER TABLE project_pool_profiles ADD COLUMN IF NOT EXISTS database_password_encrypted TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_profiles DROP COLUMN IF EXISTS dev_image",
    "ALTER TABLE project_pool_profiles DROP COLUMN IF EXISTS init_command",
    "ALTER TABLE project_pool_profiles DROP COLUMN IF EXISTS proxy_network",
    "ALTER TABLE project_pool_profiles DROP COLUMN IF EXISTS tls_cert_resolver",
    "ALTER TABLE project_pool_environments ADD COLUMN IF NOT EXISTS app_container_name VARCHAR(128) NOT NULL DEFAULT ''",
    "ALTER TABLE project_pool_environments ADD COLUMN IF NOT EXISTS host_port INTEGER",
    "ALTER TABLE project_pool_environments DROP COLUMN IF EXISTS app_service_name",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_project_pool_environments_host_port ON project_pool_environments (host_port) WHERE host_port IS NOT NULL",
    "ALTER TABLE storage_buckets ADD COLUMN IF NOT EXISTS endpoint_url VARCHAR(500) NOT NULL DEFAULT ''",
    "ALTER TABLE storage_buckets ADD COLUMN IF NOT EXISTS region VARCHAR(100) NOT NULL DEFAULT ''",
    "ALTER TABLE storage_buckets ADD COLUMN IF NOT EXISTS use_path_style BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS ssh_username VARCHAR(120) NOT NULL DEFAULT 'root'",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS ssh_port INTEGER NOT NULL DEFAULT 22",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS project_pool_build_path VARCHAR(1024) NOT NULL DEFAULT ''",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS environment VARCHAR(80) NOT NULL DEFAULT ''",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS owner VARCHAR(120) NOT NULL DEFAULT ''",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS tags JSON NOT NULL DEFAULT '[]'",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS ssh_private_key_hash VARCHAR(1024) NOT NULL DEFAULT ''",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS ssh_private_key_encrypted TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS ssh_host_key_fingerprint VARCHAR(200) NOT NULL DEFAULT ''",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS host_key_verification_pending BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS ssh_check_interval_minutes INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE monitored_servers ALTER COLUMN ssh_check_interval_minutes SET DEFAULT 1",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS is_setup_pending BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS last_ssh_checked_at TIMESTAMPTZ",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS last_ssh_status VARCHAR(30) NOT NULL DEFAULT 'pending'",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS last_ssh_error VARCHAR(2000) NOT NULL DEFAULT ''",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS last_ssh_latency_ms INTEGER",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS docker_access_status VARCHAR(24) NOT NULL DEFAULT 'unknown'",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS ssh_sudo_available BOOLEAN",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS docker_access_checked_at TIMESTAMPTZ",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS container_sync_status VARCHAR(24) NOT NULL DEFAULT 'unknown'",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS container_sync_checked_at TIMESTAMPTZ",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS container_sync_last_success_at TIMESTAMPTZ",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS container_sync_error VARCHAR(500) NOT NULL DEFAULT ''",
    "ALTER TABLE monitored_servers ADD COLUMN IF NOT EXISTS group_id INTEGER REFERENCES server_groups(id) ON DELETE SET NULL",
    "ALTER TABLE server_command_runs ADD COLUMN IF NOT EXISTS server_name VARCHAR(160) NOT NULL DEFAULT ''",
    "ALTER TABLE server_command_runs ADD COLUMN IF NOT EXISTS server_address VARCHAR(500) NOT NULL DEFAULT ''",
    "ALTER TABLE server_command_runs ADD COLUMN IF NOT EXISTS working_directory VARCHAR(2000) NOT NULL DEFAULT ''",
    "ALTER TABLE server_command_runs ADD COLUMN IF NOT EXISTS project_type VARCHAR(3) NOT NULL DEFAULT 'SSC'",
    "ALTER TABLE server_command_runs ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE server_command_runs ADD COLUMN IF NOT EXISTS variables_encrypted TEXT NOT NULL DEFAULT ''",
    "CREATE INDEX IF NOT EXISTS ix_server_command_runs_finished_at ON server_command_runs (finished_at)",
    "ALTER TABLE server_command_projects ADD COLUMN IF NOT EXISTS tag_id INTEGER REFERENCES server_command_tags(id) ON DELETE SET NULL",
    "ALTER TABLE server_command_projects ADD COLUMN IF NOT EXISTS project_type VARCHAR(3) NOT NULL DEFAULT 'SSC'",
    "ALTER TABLE server_commands ADD COLUMN IF NOT EXISTS server_id INTEGER REFERENCES monitored_servers(id) ON DELETE RESTRICT",
    "ALTER TABLE server_commands ADD COLUMN IF NOT EXISTS working_directory VARCHAR(2000)",
    "CREATE INDEX IF NOT EXISTS ix_server_commands_server_id ON server_commands (server_id)",
    "CREATE INDEX IF NOT EXISTS ix_server_command_projects_tag_id ON server_command_projects (tag_id)",
    "ALTER TABLE server_metrics_samples ADD COLUMN IF NOT EXISTS network_rx_bytes_per_second DOUBLE PRECISION",
    "ALTER TABLE server_metrics_samples ADD COLUMN IF NOT EXISTS network_tx_bytes_per_second DOUBLE PRECISION",
    "ALTER TABLE server_metrics_samples ADD COLUMN IF NOT EXISTS network_rx_total_bytes BIGINT",
    "ALTER TABLE server_metrics_samples ADD COLUMN IF NOT EXISTS network_tx_total_bytes BIGINT",
    "ALTER TABLE server_metrics_samples ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'scheduled'",
    "CREATE INDEX IF NOT EXISTS ix_server_metrics_samples_source ON server_metrics_samples (source)",
    "DELETE FROM worker_job_status WHERE job_id IN ('backup-sync', 'backup-alerts')",
    "ALTER TABLE sms_delivery_logs ADD COLUMN IF NOT EXISTS provider_response TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE server_sms_alert_configs ADD COLUMN IF NOT EXISTS memory_threshold DOUBLE PRECISION",
    "ALTER TABLE server_sms_alert_configs ADD COLUMN IF NOT EXISTS disk_threshold DOUBLE PRECISION",
    "ALTER TABLE telegram_chats ADD COLUMN IF NOT EXISTS is_allowed BOOLEAN NOT NULL DEFAULT TRUE",
    """
            INSERT INTO server_check_history (server_id, status, error_message, latency_ms, checked_at)
            SELECT id, last_ssh_status, COALESCE(last_ssh_error, ''), last_ssh_latency_ms, last_ssh_checked_at
            FROM monitored_servers
            WHERE last_ssh_checked_at IS NOT NULL
            ON CONFLICT (server_id, checked_at) DO NOTHING
        """,
    """
            UPDATE storage_buckets AS bucket
            SET endpoint_url = account.endpoint_url,
                region = account.region,
                use_path_style = account.use_path_style
            FROM s3_accounts AS account
            WHERE bucket.s3_account_id = account.id
              AND bucket.endpoint_url = ''
        """,
    "ALTER TABLE telegram_notification_routes ADD COLUMN IF NOT EXISTS "
    "bot_id INTEGER REFERENCES telegram_bots(id) ON DELETE CASCADE",
    """
            DO $$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_schema = current_schema()
                      AND table_name = 'telegram_notification_routes'
                      AND column_name = 'chat_id_id'
                ) THEN
                    UPDATE telegram_notification_routes AS route
                    SET bot_id = chat.bot_id
                    FROM telegram_chats AS chat
                    WHERE route.chat_id_id = chat.id
                      AND route.bot_id IS NULL;
                END IF;
            END;
            $$;
        """,
    "ALTER TABLE telegram_notification_routes ALTER COLUMN bot_id SET NOT NULL",
    "ALTER TABLE telegram_notification_routes DROP CONSTRAINT IF EXISTS uq_telegram_route_target",
    "ALTER TABLE telegram_notification_routes DROP COLUMN IF EXISTS chat_id_id CASCADE",
    "DROP INDEX IF EXISTS ix_telegram_routes_chat_id",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_telegram_route_target_bot "
    "ON telegram_notification_routes (target_type, target_id, bot_id)",
)


def apply_schema_upgrades(engine: Engine) -> None:
    """Create missing tables, then apply every upgrade statement in order."""
    Base.metadata.create_all(bind=engine)
    for statements in (RECENT_UPGRADES, LEGACY_UPGRADES):
        with engine.begin() as connection:
            for statement in statements:
                connection.execute(text(statement))
