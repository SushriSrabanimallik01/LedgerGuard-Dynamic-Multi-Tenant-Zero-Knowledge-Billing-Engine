import { Request, Response } from 'express';
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken
} from '../security/jwt';
import { comparePassword, hashPassword } from '../security/password';
import { securityConfig } from '../security/securityConfig';
import { buildRevocationKey, getTokenBlacklistStore } from '../security/tokenBlacklist';
import { IUser, LoginResponseData, UserRole } from '@shared/types/auth.types';
import {
  ApiResponseSuccess,
  ApiResponseError,
  ErrorCode,
  HttpStatus
} from '@shared/types/api.types';
import { LoginInput, RefreshTokenInput, RegisterUserInput } from '../validators/authValidator';
import {
  IUserRepository,
  InMemoryUserRepository,
  getUserRepository,
  setUserRepository,
  MongoUserRepository,
  mapMongoUserToDomain
} from '../repositories/userRepository';

export {
  IUserRepository,
  InMemoryUserRepository,
  getUserRepository,
  setUserRepository,
  MongoUserRepository,
  mapMongoUserToDomain
};

/**
 * Fixed precomputed dummy bcrypt hash (cost factor 12, matching BCRYPT_SALT_ROUNDS).
 * Used when a user lookup returns null to execute a real bcrypt comparison,
 * mitigating timing-based user enumeration side channels.
 */
const DUMMY_PASSWORD_HASH = '$2a$12$mrDu.ju4jNcwAkvYM05rzu0tzfhqh7frPJgSOfZJQppIhCkXSaXfa';

/**
 * User Registration Handler
 * Registers a user under an organization workspace using repository abstraction.
 * Blocks privilege escalation by rejecting self-registration as SUPER_ADMIN.
 */
export async function register(
  req: Request<unknown, unknown, RegisterUserInput>,
  res: Response<ApiResponseSuccess<LoginResponseData> | ApiResponseError>
): Promise<void> {
  const { email, password, role, organizationId } = req.body;

  if (role === UserRole.SUPER_ADMIN) {
    res.status(HttpStatus.FORBIDDEN).json({
      success: false,
      message: 'Forbidden: cannot self-register with super_admin privileges',
      error: {
        code: ErrorCode.FORBIDDEN_INSUFFICIENT_ROLE
      }
    });
    return;
  }

  try {
    const userRepo = getUserRepository();
    const existingUser = await userRepo.findByEmail(email);

    if (existingUser) {
      res.status(HttpStatus.CONFLICT).json({
        success: false,
        message: 'An account with this email already exists',
        error: {
          code: ErrorCode.BAD_REQUEST
        }
      });
      return;
    }

    const passwordHash = await hashPassword(password);
    const createdUser = await userRepo.create({
      email,
      passwordHash,
      role,
      organizationId,
      isActive: true
    });

    const accessToken = generateAccessToken({
      userId: createdUser.id,
      email: createdUser.email,
      role: createdUser.role,
      organizationId: createdUser.organizationId
    });

    const refreshToken = generateRefreshToken(createdUser.id, createdUser.organizationId);

    res.status(HttpStatus.CREATED).json({
      success: true,
      message: 'Account registered successfully',
      data: {
        accessToken,
        refreshToken,
        expiresIn: securityConfig.jwt.expiresIn,
        user: {
          id: createdUser.id,
          email: createdUser.email,
          role: createdUser.role,
          organizationId: createdUser.organizationId
        }
      }
    });
  } catch {
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      success: false,
      message: 'An unexpected error occurred during registration',
      error: {
        code: ErrorCode.INTERNAL_SERVER_ERROR
      }
    });
  }
}

/**
 * User Login Handler
 */
export async function login(
  req: Request<unknown, unknown, LoginInput>,
  res: Response<ApiResponseSuccess<LoginResponseData> | ApiResponseError>
): Promise<void> {
  const { email, password } = req.body;

  try {
    const userRepo = getUserRepository();
    const user = await userRepo.findByEmail(email);

    // Timing-attack mitigation:
    // If user exists, compare against stored hash; if user does not exist, run comparison against dummy hash.
    let isPasswordValid = false;
    if (user) {
      isPasswordValid = await comparePassword(password, user.passwordHash);
    } else {
      // Execute dummy bcrypt comparison with cost factor 12 (result discarded; user remains null)
      await comparePassword(password, DUMMY_PASSWORD_HASH);
      isPasswordValid = false;
    }

    if (!user || !isPasswordValid) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        success: false,
        message: 'Invalid email or password',
        error: {
          code: ErrorCode.AUTH_CREDENTIALS_INVALID
        }
      });
      return;
    }

    if (!user.isActive) {
      res.status(HttpStatus.FORBIDDEN).json({
        success: false,
        message: 'Account is deactivated. Please contact your organization administrator.',
        error: {
          code: ErrorCode.FORBIDDEN_INSUFFICIENT_ROLE
        }
      });
      return;
    }

    // Generate tokens
    const accessToken = generateAccessToken({
      userId: user.id,
      email: user.email,
      role: user.role,
      organizationId: user.organizationId
    });

    const refreshToken = generateRefreshToken(user.id, user.organizationId);

    res.status(HttpStatus.OK).json({
      success: true,
      message: 'Login successful',
      data: {
        accessToken,
        refreshToken,
        expiresIn: securityConfig.jwt.expiresIn,
        user: {
          id: user.id,
          email: user.email,
          role: user.role,
          organizationId: user.organizationId
        }
      }
    });
  } catch {
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      success: false,
      message: 'An unexpected error occurred during login',
      error: {
        code: ErrorCode.INTERNAL_SERVER_ERROR
      }
    });
  }
}

/**
 * Refresh Access Token Handler
 *
 * Security Guarantees:
 * - Uses dedicated cryptographic secret (JWT_REFRESH_SECRET) separated from access tokens.
 * - Rejects refresh tokens revoked via /api/v1/auth/logout (Redis-backed with in-memory fallback).
 * - Confirms that user exists in repository and is currently active.
 */
export async function refresh(
  req: Request<unknown, unknown, RefreshTokenInput>,
  res: Response<ApiResponseSuccess<{ accessToken: string; expiresIn: string | number }> | ApiResponseError>
): Promise<void> {
  const { refreshToken } = req.body;

  try {
    const decoded = verifyRefreshToken(refreshToken);

    const blacklist = getTokenBlacklistStore();
    const revocationKey = buildRevocationKey(refreshToken, decoded.jti);
    if (await blacklist.isRevoked(revocationKey)) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        success: false,
        message: 'Refresh token has been revoked',
        error: {
          code: ErrorCode.AUTH_TOKEN_INVALID
        }
      });
      return;
    }

    const userRepo = getUserRepository();
    const user = await userRepo.findById(decoded.sub);
    if (!user || !user.isActive) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        success: false,
        message: 'User session has expired or account is inactive',
        error: {
          code: ErrorCode.AUTH_TOKEN_INVALID
        }
      });
      return;
    }

    const newAccessToken = generateAccessToken({
      userId: user.id,
      email: user.email,
      role: user.role,
      organizationId: user.organizationId
    });

    res.status(HttpStatus.OK).json({
      success: true,
      message: 'Token refreshed successfully',
      data: {
        accessToken: newAccessToken,
        expiresIn: securityConfig.jwt.expiresIn
      }
    });
  } catch {
    res.status(HttpStatus.UNAUTHORIZED).json({
      success: false,
      message: 'Invalid or expired refresh token',
      error: {
        code: ErrorCode.AUTH_TOKEN_INVALID
      }
    });
  }
}

/**
 * Logout / Refresh Token Revocation Handler
 * Revokes the provided refresh token until its natural expiration timestamp.
 */
export async function logout(
  req: Request<unknown, unknown, RefreshTokenInput>,
  res: Response<ApiResponseSuccess<{ revoked: boolean }> | ApiResponseError>
): Promise<void> {
  const { refreshToken } = req.body;

  try {
    const decoded = verifyRefreshToken(refreshToken);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const remainingTtl = decoded.exp ? Math.max(1, decoded.exp - nowSeconds) : 7 * 24 * 60 * 60;

    const blacklist = getTokenBlacklistStore();
    const revocationKey = buildRevocationKey(refreshToken, decoded.jti);
    await blacklist.revoke(revocationKey, remainingTtl);

    res.status(HttpStatus.OK).json({
      success: true,
      message: 'Logged out successfully',
      data: {
        revoked: true
      }
    });
  } catch {
    res.status(HttpStatus.UNAUTHORIZED).json({
      success: false,
      message: 'Invalid or expired refresh token',
      error: {
        code: ErrorCode.AUTH_TOKEN_INVALID
      }
    });
  }
}

/**
 * Current Authenticated User Profile Handler
 */
export async function getCurrentUser(
  req: Request,
  res: Response<ApiResponseSuccess<unknown> | ApiResponseError>
): Promise<void> {
  if (!req.user) {
    res.status(HttpStatus.UNAUTHORIZED).json({
      success: false,
      message: 'Not authenticated',
      error: {
        code: ErrorCode.AUTH_TOKEN_MISSING
      }
    });
    return;
  }

  res.status(HttpStatus.OK).json({
    success: true,
    message: 'User profile retrieved successfully',
    data: {
      user: req.user
    }
  });
}
