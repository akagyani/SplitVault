"""Repository for user and wallet persistence."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.security import normalize_address
from app.models.identity import User, Wallet


class IdentityRepository:
    """Async data access for Privy users and verified wallets."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get_user_by_did(self, privy_did: str) -> User | None:
        stmt = (
            select(User)
            .options(selectinload(User.wallets))
            .where(User.privy_did == privy_did)
            .execution_options(populate_existing=True)
        )
        result = await self.session.execute(stmt)
        return result.scalar_one_or_none()

    async def upsert_user_with_wallets(
        self,
        privy_did: str,
        email: str | None,
        verified_wallets: list[tuple[str, str]],
    ) -> User:
        """Upsert user and synchronize verified wallet ownership."""
        user = await self.get_user_by_did(privy_did)
        existing_by_addr: dict[str, Wallet] = {}
        if user is None:
            user = User(privy_did=privy_did, email=email)
            self.session.add(user)
            await self.session.flush()
        else:
            if email and user.email != email:
                user.email = email
            existing_by_addr = {w.address: w for w in user.wallets}
        for idx, (raw_addr, wallet_type) in enumerate(verified_wallets):
            addr = normalize_address(raw_addr)
            is_primary = idx == 0
            if addr in existing_by_addr:
                existing_by_addr[addr].wallet_type = wallet_type
                existing_by_addr[addr].is_primary = is_primary
            else:
                # Reassign or create wallet owned by this verified DID
                existing_global = await self.session.get(Wallet, addr)
                if existing_global is not None:
                    existing_global.user_id = user.id
                    existing_global.wallet_type = wallet_type
                    existing_global.is_primary = is_primary
                else:
                    self.session.add(
                        Wallet(address=addr, user_id=user.id, wallet_type=wallet_type, is_primary=is_primary)
                    )

        await self.session.commit()
        return (await self.get_user_by_did(privy_did)) or user
