"""Third-party integrations: ArvanCloud DNS and servers, ParsPack DNS and VPN connections.

Modules are included in this order; keep static paths ahead of parameter paths
that could match them.
"""

from fastapi import APIRouter

from app.api.routes.integrations import arvan_cloud, arvan_dns, parspack_dns, vpn

router = APIRouter()
router.include_router(arvan_dns.router)
router.include_router(parspack_dns.router)
router.include_router(arvan_cloud.router)
router.include_router(vpn.router)
