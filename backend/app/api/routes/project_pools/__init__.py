"""Project pools: repositories, project build folders, domains, environment profiles and environments.

Modules are included in this order; keep static paths ahead of parameter paths
that could match them.
"""

from fastapi import APIRouter

from app.api.routes.project_pools import (
    build_commands,
    build_folder_list,
    build_folders,
    configuration,
    domain_binding,
    domains,
    env_file,
    environment_terminal,
    environments,
    profiles,
    projects,
    repositories,
    source,
)

router = APIRouter()
router.include_router(repositories.router)
router.include_router(build_folders.router)
router.include_router(source.router)
router.include_router(env_file.router)
router.include_router(build_commands.router)
router.include_router(domain_binding.router)
router.include_router(build_folder_list.router)
router.include_router(projects.router)
router.include_router(domains.router)
router.include_router(configuration.router)
router.include_router(profiles.router)
router.include_router(environments.router)
router.include_router(environment_terminal.router)
