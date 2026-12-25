"""Structured application errors matching frontend VaultError codes."""


class AppError(Exception):
    """Base application error serialized as `{error, code}`."""

    def __init__(self, message: str, code: str = "unknown", status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code


class UnauthorizedError(AppError):
    def __init__(self, message: str = "Authentication required.", code: str = "unauthorized") -> None:
        super().__init__(message, code=code, status_code=401)


class ForbiddenError(AppError):
    def __init__(self, message: str = "You do not have permission to access this resource.", code: str = "forbidden") -> None:
        super().__init__(message, code=code, status_code=403)


class NotFoundError(AppError):
    def __init__(self, message: str = "Resource not found.", code: str = "not-found") -> None:
        super().__init__(message, code=code, status_code=404)


class RateLimitError(AppError):
    def __init__(
        self,
        message: str = "Too many requests. Wait a minute and try again.",
        retry_after_seconds: int = 60,
    ) -> None:
        super().__init__(message, code="rate-limited", status_code=429)
        self.retry_after_seconds = max(1, retry_after_seconds)


class ConflictError(AppError):
    def __init__(self, message: str = "Idempotency key conflict.", code: str = "idempotency-conflict") -> None:
        super().__init__(message, code=code, status_code=409)


class ServiceUnavailableError(AppError):
    def __init__(self, message: str, code: str = "service-unavailable") -> None:
        super().__init__(message, code=code, status_code=503)
