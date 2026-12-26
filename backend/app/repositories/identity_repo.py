"""Repository for user and wallet persistence."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.core.security import normalize_address
from app.models.identity import User, Wallet


class IdentityRepository:
    """Async data access for Privy users and verified wallets."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def get_user_by_did(self, privy_did: str) -> User | None:
        stmt = (
            select(User)
            .options(joinedload(User.wallets))
            .where(User.privy_did == privy_did)
            .execution_options(populate_existing=True)
        )
        result = await self.session.execute(stmt)
        return result.unique().scalar_one_or_none()

    async def upsert_user_with_wallets(
        self,
        privy_did: str,
        email: str | None,
        verified_wallets: list[tuple[str, str]],
    ) -> User:
        """Persist identity and return a freshly loaded user with wallets."""
        user = await self._persist_user_with_wallets(privy_did, email, verified_wallets)
        return (await self.get_user_by_did(privy_did)) or user

    async def sync_user_with_wallets(
        self,
        privy_did: str,
        email: str | None,
        verified_wallets: list[tuple[str, str]],
    ) -> None:
        """Persist verified ownership when the caller needs no ORM result."""
        await self._persist_user_with_wallets(privy_did, email, verified_wallets)

    async def _persist_user_with_wallets(
        self,
        privy_did: str,
        email: str | None,
        verified_wallets: list[tuple[str, str]],
    ) -> User:
        # Privy already deduplicates wallets; preserve the first verified
        # occurrence here too, including the primary-wallet order.
        normalized: dict[str, str] = {}
        for raw_addr, wallet_type in verified_wallets:
            normalized.setdefault(normalize_address(raw_addr), wallet_type)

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
        # Resolve missing wallets in bounded batches rather than a SELECT
        # for each address. Reassignment remains restricted to the verified
        # addresses supplied by the caller.
        missing = [addr for addr in normalized if addr not in existing_by_addr]
        for start in range(0, len(missing), 500):
            stmt = select(Wallet).where(Wallet.address.in_(missing[start:start + 500]))
            rows = (await self.session.execute(stmt)).scalars().all()
            existing_by_addr.update({wallet.address: wallet for wallet in rows})

        for idx, (addr, wallet_type) in enumerate(normalized.items()):
            wallet = existing_by_addr.get(addr)
            if wallet is None:
                self.session.add(
                    Wallet(address=addr, user_id=user.id, wallet_type=wallet_type, is_primary=idx == 0)
                )
            else:
                wallet.user_id = user.id
                wallet.wallet_type = wallet_type
                wallet.is_primary = idx == 0

        await self.session.commit()
        return user
