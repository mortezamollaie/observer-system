"""SQLAlchemy models, grouped by domain.

Importing this package registers every table on Base.metadata, which the startup
schema step (create_all) relies on. Code imports models from their domain module.
"""

from app.db.base import Base
from app.db.models.backups import (
    BackupObject,
    BackupSyncRun,
    ContainerBackupJob,
    ContainerBackupRun,
    Project,
    S3Account,
    StorageBucket,
)
from app.db.models.commands import (
    ServerCommand,
    ServerCommandFolder,
    ServerCommandProject,
    ServerCommandRun,
    ServerCommandTag,
)
from app.db.models.deployments import AutoDeploymentDelivery, AutoDeploymentProject
from app.db.models.dns import ArvanDnsAccount, ParsPackDnsAccount
from app.db.models.github import (
    GitHubInstallation,
    GitHubInstallAttempt,
    GitHubPullRequest,
    GitHubRepository,
    GitHubRepositoryExclusion,
)
from app.db.models.monitoring import (
    MonitoringSettings,
    ServerAlertConfig,
    ServerOutageNotificationState,
    ServerSmsAlertConfig,
    SmsDeliveryLog,
    SmsProviderSettings,
    UptimeCheck,
    UptimeMonitor,
    WorkerJobStatus,
)
from app.db.models.project_pools import (
    ProjectPoolAuditEvent,
    ProjectPoolBuildFolder,
    ProjectPoolCommandRun,
    ProjectPoolDomain,
    ProjectPoolEnvironment,
    ProjectPoolEnvironmentEvent,
    ProjectPoolProfile,
    ProjectPoolProject,
    ProjectPoolRepository,
)
from app.db.models.references import ProjectSource, ReferenceProject
from app.db.models.servers import (
    InstallerTask,
    MonitoredServer,
    ServerAuditEvent,
    ServerCheckHistory,
    ServerContainer,
    ServerGroup,
    ServerGroupMembership,
    ServerLogSnapshot,
    ServerMaintenanceWindow,
    ServerMetricsSample,
    ServerOutage,
    ServerProbe,
    ServerProbeHistory,
)
from app.db.models.telegram import TelegramBot, TelegramChat, TelegramDelivery, TelegramNotificationRoute
from app.db.models.users import User
from app.db.models.vpn import VpnNode, VpnSubscription

__all__ = [
    "Base",
    "S3Account",
    "Project",
    "StorageBucket",
    "BackupObject",
    "BackupSyncRun",
    "ContainerBackupJob",
    "ContainerBackupRun",
    "ServerCommandTag",
    "ServerCommandFolder",
    "ServerCommandProject",
    "ServerCommand",
    "ServerCommandRun",
    "AutoDeploymentProject",
    "AutoDeploymentDelivery",
    "ArvanDnsAccount",
    "ParsPackDnsAccount",
    "GitHubInstallAttempt",
    "GitHubInstallation",
    "GitHubRepository",
    "GitHubRepositoryExclusion",
    "GitHubPullRequest",
    "MonitoringSettings",
    "WorkerJobStatus",
    "ServerAlertConfig",
    "SmsProviderSettings",
    "ServerSmsAlertConfig",
    "SmsDeliveryLog",
    "ServerOutageNotificationState",
    "UptimeMonitor",
    "UptimeCheck",
    "ProjectPoolRepository",
    "ProjectPoolProject",
    "ProjectPoolBuildFolder",
    "ProjectPoolCommandRun",
    "ProjectPoolProfile",
    "ProjectPoolAuditEvent",
    "ProjectPoolEnvironment",
    "ProjectPoolEnvironmentEvent",
    "ProjectPoolDomain",
    "ReferenceProject",
    "ProjectSource",
    "MonitoredServer",
    "ServerContainer",
    "ServerCheckHistory",
    "ServerOutage",
    "ServerGroup",
    "ServerGroupMembership",
    "ServerMaintenanceWindow",
    "ServerProbe",
    "ServerProbeHistory",
    "ServerAuditEvent",
    "InstallerTask",
    "ServerLogSnapshot",
    "ServerMetricsSample",
    "TelegramBot",
    "TelegramChat",
    "TelegramNotificationRoute",
    "TelegramDelivery",
    "User",
    "VpnSubscription",
    "VpnNode",
]
