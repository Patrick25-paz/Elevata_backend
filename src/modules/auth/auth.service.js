import authRepository from './auth.repository.js';
import userRepository from '../users/user.repository.js';
import { hashPassword, comparePassword } from '../../utils/hash.js';
import { generateAccessToken, generateRefreshToken, verifyRefreshToken } from '../../utils/jwt.js';
import { AppError } from '../../utils/errors.js';
import { sendEmail } from '../../utils/resend.js';
import prisma from '../../config/prisma.js';
import { assertSelectableBusinessType, assertSelectableSubType } from '../categories/categoryRules.js';
import { randomInt } from 'crypto';

/** Wrong guesses allowed before an emailed code is thrown away. */
const MAX_CODE_ATTEMPTS = 5;
/** Password-reset codes share the EmailVerification table under this key prefix. */
const resetKey = (email) => `reset:${email}`;
/** Cryptographically random 6-digit code. */
const newCode = () => String(randomInt(100000, 1000000));

/**
 * Checks a submitted code against the stored one, counting wrong guesses.
 * Throws an AppError when the code is missing, expired, wrong or used up.
 */
async function checkStoredCode(key, code, missingMessage) {
  const record = await prisma.emailVerification.findUnique({ where: { email: key } });
  if (!record) throw new AppError(missingMessage, 400);

  if (record.expiresAt < new Date()) {
    await prisma.emailVerification.delete({ where: { email: key } }).catch(() => undefined);
    throw new AppError('This code has expired. Please request a new one.', 400);
  }

  if (record.code !== code) {
    const attempts = record.attempts + 1;
    if (attempts >= MAX_CODE_ATTEMPTS) {
      await prisma.emailVerification.delete({ where: { email: key } }).catch(() => undefined);
      throw new AppError('Too many incorrect attempts. Please request a new code.', 400);
    }
    await prisma.emailVerification.update({ where: { email: key }, data: { attempts } });
    throw new AppError(`Incorrect code. ${MAX_CODE_ATTEMPTS - attempts} attempt(s) left.`, 400);
  }

  return record;
}

class AuthService {
  /**
   * Generates a 6-digit numeric verification code and sends it via Resend.
   * @param {string} email - Recipient email
   */
  async sendVerificationCode(email) {
    if (!email) {
      throw new AppError('Email address is required', 400);
    }

    // Check if email is already taken
    const existingUser = await userRepository.findByEmail(email);
    if (existingUser) {
      throw new AppError('Email address is already registered', 409);
    }

    const code = newCode();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await prisma.emailVerification.upsert({
      where: { email },
      update: { code, expiresAt, verified: false, attempts: 0 },
      create: { email, code, expiresAt, verified: false, attempts: 0 }
    });

    // Send email using Resend
    const subject = 'Verify your email - Elevata';
    const html = `
      <div style="background-color: #f8fafc; padding: 40px 10px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
        <div style="max-width: 500px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 24px; padding: 40px; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.02), 0 8px 10px -6px rgba(0, 0, 0, 0.02);">
          <!-- Logo -->
          <div style="text-align: center; margin-bottom: 30px;">
            <img src="https://res.cloudinary.com/vamxvage/image/upload/v1786182605/elevata_logo_new_nrtjnj.png" alt="Elevata Logo" style="height: 48px; width: 48px; display: inline-block; vertical-align: middle; margin-right: 10px;" />
            <span style="font-size: 24px; font-weight: 800; color: #0f74e7; letter-spacing: -0.03em; vertical-align: middle;">Elevata</span>
          </div>
          
          <!-- Title -->
          <h1 style="font-size: 22px; font-weight: 800; color: #1e293b; text-align: center; margin: 0 0 12px 0; letter-spacing: -0.02em;">Verify your email address</h1>
          
          <p style="font-size: 15px; color: #64748b; line-height: 1.6; text-align: center; margin: 0 0 32px 0;">
            Thank you for choosing Elevata. Enter the verification code below in your registration window to activate your account.
          </p>
          
          <!-- Code Box -->
          <div style="background: linear-gradient(135deg, #f0f6ff 0%, #e5f0ff 100%); border: 1px solid #bfdbfe; border-radius: 16px; padding: 24px 20px; text-align: center; margin: 0 0 32px 0;">
            <div style="font-size: 12px; font-weight: 700; color: #1d4ed8; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 8px;">Your Verification Code</div>
            <div style="font-size: 36px; font-weight: 800; color: #0f74e7; letter-spacing: 8px; font-family: 'SF Pro Mono', Menlo, Monaco, Consolas, monospace; display: inline-block; padding-left: 8px;">
              ${code}
            </div>
          </div>
          
          <!-- Warning -->
          <p style="font-size: 13px; color: #94a3b8; line-height: 1.5; text-align: center; margin: 0 0 40px 0;">
            This code is active for <strong>10 minutes</strong>. If you did not initiate this request, you can safely disregard this message.
          </p>
          
          <!-- Divider -->
          <div style="height: 1px; background-color: #f1f5f9; margin-bottom: 24px;"></div>
          
          <!-- Footer -->
          <div style="text-align: center;">
            <p style="font-size: 12px; color: #94a3b8; margin: 0 0 8px 0; line-height: 1.4;">
              Need help? Contact our support team at <a href="mailto:info@voltaleltd.com" style="color: #0f74e7; text-decoration: none; font-weight: 600;">info@voltaleltd.com</a>
            </p>
            <p style="font-size: 11px; color: #cbd5e1; margin: 0;">
              &copy; 2026 Elevata. All rights reserved.<br />
              Kigali, Rwanda
            </p>
          </div>
        </div>
      </div>
    `;

    try {
      await sendEmail({ to: email, subject, html });
    } catch (error) {
      console.error('Failed to send verification email:', error.message);
      throw new AppError('We could not send the verification email. Please check the address or try again later.', 502);
    }

    return true;
  }

  /**
   * Validates the 6-digit verification code.
   * @param {string} email - User email
   * @param {string} code - Submitted code
   */
  async verifyCode(email, code) {
    if (!email || !code) {
      throw new AppError('Email and verification code are required', 400);
    }

    await checkStoredCode(email, code, 'No verification code was sent for this email address. Please request one.');

    // Mark as verified, extend validity for registration flow
    await prisma.emailVerification.update({
      where: { email },
      data: {
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
        verified: true
      }
    });

    return true;
  }

  /**
   * Registers a business user and hashes their password.
   * @param {object} data - Full registration request body
   */
  async register(data) {
    // 1. Check if email is already taken
    const existingUser = await userRepository.findByEmail(data.email);
    if (existingUser) {
      throw new AppError('Email address is already registered', 409);
    }

    const verification = await prisma.emailVerification.findUnique({ where: { email: data.email } });
    if (!verification || !verification.verified || verification.expiresAt < new Date()) {
      if (verification && verification.expiresAt < new Date()) {
        await prisma.emailVerification.delete({ where: { email: data.email } });
      }
      throw new AppError('Please verify your email address before registering', 400);
    }

    // 2. Hash the user's password
    const hashedPassword = await hashPassword(data.password);

    // 3. Separate core credentials
    const userData = {
      email: data.email,
      password: hashedPassword,
      phone: data.phone,
      isVerified: true
    };

    let newUser;

    // 4. Save to database based on registration type
    if (data.registrationType === 'FINANCIAL_INSTITUTION') {
      const fiData = {
        institutionName: data.institutionName,
        representativeName: data.representativeName,
        category: data.category,
        operatingScope: data.operatingScope,
        licenseNumber: data.licenseNumber,
        website: data.website || null
      };
      newUser = await authRepository.registerFinancialInstitution(userData, fiData);
    } else {
      // Business type must be a built-in default or a category an admin has created.
      const requestedType = String(data.businessType || '').trim();
      await assertSelectableBusinessType(requestedType);
      const businessSubType = await assertSelectableSubType(requestedType, data.businessSubType);
      const businessData = {
        businessName: data.businessName,
        ownerName: data.ownerName,
        businessType: data.businessType,
        businessSubType,
        province: data.province,
        district: data.district,
        sector: data.sector,
        cell: data.cell,
        village: data.village,
        knownPlace: data.knownPlace,
        latitude: data.latitude,
        longitude: data.longitude
      };
      newUser = await authRepository.registerBusiness(userData, businessData);
    }

    // Clean up verification store
    await prisma.emailVerification.delete({ where: { email: data.email } }).catch(() => undefined);

    // 5. Generate authentication tokens
    const accessToken = generateAccessToken(newUser);
    const refreshToken = generateRefreshToken(newUser);

    // 6. Save active refresh token in database
    await userRepository.updateRefreshToken(newUser.id, refreshToken);

    return {
      user: {
        id: newUser.id,
        email: newUser.email,
        phone: newUser.phone,
        role: newUser.role,
        isVerified: newUser.isVerified,
        isPilotApproved: newUser.isPilotApproved,
        is_approved: newUser.is_approved,
        business: newUser.business || null,
        financialInstitution: newUser.financialInstitution || null
      },
      token: accessToken,
      refreshToken
    };
  }

  /**
   * Logs a user in after validating their credentials.
   * @param {string} email - Email
   * @param {string} password - Raw password
   */
  async login(email, password) {
    // 1. Fetch user by email
    const user = await userRepository.findByEmail(email);
    if (!user) {
      throw new AppError('Invalid email or password', 401);
    }

    // 2. Compare passwords
    const isPasswordMatch = await comparePassword(password, user.password);
    if (!isPasswordMatch) {
      throw new AppError('Invalid email or password', 401);
    }

    // 3. Check active state
    if (!user.isActive) {
      throw new AppError('Your account has been deactivated. Please contact support.', 401);
    }

    // 4. Generate tokens
    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);

    // 5. Save refresh token to database
    await userRepository.updateRefreshToken(user.id, refreshToken);

    return {
      user: {
        id: user.id,
        email: user.email,
        phone: user.phone,
        role: user.role,
        isVerified: user.isVerified,
        isPilotApproved: user.isPilotApproved,
        is_approved: user.is_approved,
        business: user.business || null,
        financialInstitution: user.financialInstitution || null
      },
      token: accessToken,
      refreshToken
    };
  }

  /**
   * Refreshes JWT access and refresh tokens.
   * Performs token rotation and verifies validity.
   * @param {string} incomingRefreshToken - Refresh token from user
   */
  async refreshTokens(incomingRefreshToken) {
    try {
      // 1. Verify the signature and expiration of the token
      const decoded = verifyRefreshToken(incomingRefreshToken);

      // 2. Fetch user to confirm active state and check saved token matches
      const user = await userRepository.findById(decoded.id);
      if (!user || !user.isActive || user.refreshToken !== incomingRefreshToken) {
        throw new AppError('Invalid or expired refresh token. Please login again.', 401);
      }

      // 3. Generate new token pair (rotation)
      const newAccessToken = generateAccessToken(user);
      const newRefreshToken = generateRefreshToken(user);

      // 4. Update the database with the rotated token
      await userRepository.updateRefreshToken(user.id, newRefreshToken);

      return {
        token: newAccessToken,
        refreshToken: newRefreshToken
      };
    } catch {
      throw new AppError('Your session has expired. Please log in again.', 401);
    }
  }

  /**
   * Generates a 6-digit password reset code and sends it via Resend.
   * @param {string} email - Recipient email
   */
  async sendPasswordResetCode(email) {
    if (!email) {
      throw new AppError('Email address is required', 400);
    }

    // Same response whether or not the account exists, so this endpoint
    // cannot be used to discover which emails are registered.
    const user = await userRepository.findByEmail(email);
    if (!user) return true;

    const code = newCode();
    const key = resetKey(user.email);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await prisma.emailVerification.upsert({
      where: { email: key },
      update: { code, expiresAt, verified: false, attempts: 0 },
      create: { email: key, code, expiresAt, verified: false, attempts: 0 }
    });

    // Send email using Resend
    const subject = 'Reset your password - Elevata';
    const html = `
      <div style="background-color: #f8fafc; padding: 40px 10px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
        <div style="max-width: 500px; margin: 0 auto; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 24px; padding: 40px; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.02), 0 8px 10px -6px rgba(0, 0, 0, 0.02);">
          <!-- Logo Branding -->
          <div style="text-align: center; margin-bottom: 30px;">
            <img src="https://res.cloudinary.com/vamxvage/image/upload/v1786182605/elevata_logo_new_nrtjnj.png" alt="Elevata Logo" style="height: 48px; width: 48px; display: inline-block; vertical-align: middle; margin-right: 10px;" />
            <span style="font-size: 24px; font-weight: 800; color: #0f74e7; letter-spacing: -0.03em; vertical-align: middle;">Elevata</span>
          </div>
          
          <!-- Title -->
          <h1 style="font-size: 22px; font-weight: 800; color: #1e293b; text-align: center; margin: 0 0 12px 0; letter-spacing: -0.02em;">Reset your password</h1>
          
          <p style="font-size: 15px; color: #64748b; line-height: 1.6; text-align: center; margin: 0 0 32px 0;">
            We received a request to reset your password. Use the verification code below to complete the reset process.
          </p>
          
          <!-- Code Box -->
          <div style="background: linear-gradient(135deg, #f0f6ff 0%, #e5f0ff 100%); border: 1px solid #bfdbfe; border-radius: 16px; padding: 24px 20px; text-align: center; margin: 0 0 32px 0;">
            <div style="font-size: 12px; font-weight: 700; color: #1d4ed8; text-transform: uppercase; letter-spacing: 0.1em; margin-bottom: 8px;">Your Password Reset Code</div>
            <div style="font-size: 36px; font-weight: 800; color: #0f74e7; letter-spacing: 8px; font-family: 'SF Pro Mono', Menlo, Monaco, Consolas, monospace; display: inline-block; padding-left: 8px;">
              ${code}
            </div>
          </div>
          
          <!-- Warning -->
          <p style="font-size: 13px; color: #94a3b8; line-height: 1.5; text-align: center; margin: 0 0 40px 0;">
            This code is active for <strong>10 minutes</strong>. If you did not request a password reset, you can safely ignore this email.
          </p>
          
          <!-- Divider -->
          <div style="height: 1px; background-color: #f1f5f9; margin-bottom: 24px;"></div>
          
          <!-- Footer -->
          <div style="text-align: center;">
            <p style="font-size: 12px; color: #94a3b8; margin: 0 0 8px 0; line-height: 1.4;">
              Need help? Contact our support team at <a href="mailto:info@voltaleltd.com" style="color: #0f74e7; text-decoration: none; font-weight: 600;">info@voltaleltd.com</a>
            </p>
            <p style="font-size: 11px; color: #cbd5e1; margin: 0;">
              &copy; 2026 Elevata. All rights reserved.<br />
              Kigali, Rwanda
            </p>
          </div>
        </div>
      </div>
    `;

    try {
      await sendEmail({ to: user.email, subject, html });
    } catch (error) {
      console.error('Failed to send password reset email:', error.message);
      throw new AppError('We could not send the reset email. Please try again later.', 502);
    }

    return true;
  }

  /**
   * Resets the user password after verifying the 6-digit code.
   * @param {string} email
   * @param {string} code
   * @param {string} newPassword
   */
  async resetPassword(email, code, newPassword) {
    if (!email || !code || !newPassword) {
      throw new AppError('Email, verification code, and new password are required', 400);
    }

    const user = await userRepository.findByEmail(email);
    if (!user) {
      throw new AppError('Invalid or expired reset code. Please request a new one.', 400);
    }
    const key = resetKey(user.email);
    await checkStoredCode(key, code, 'Invalid or expired reset code. Please request a new one.');

    // Password strength check
    const strongPasswordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#])[A-Za-z\d@$!%*?&#]{8,}$/;
    if (!strongPasswordRegex.test(newPassword)) {
      throw new AppError('Password must be at least 8 characters and contain 1 uppercase letter, 1 lowercase letter, 1 number, and 1 special character.', 400);
    }

    // Hash & update password, and sign out every existing session.
    const hashedPassword = await hashPassword(newPassword);
    await userRepository.update(user.id, { password: hashedPassword, refreshToken: null });

    await prisma.emailVerification.delete({ where: { email: key } }).catch(() => undefined);

    return true;
  }

  /**
   * Revokes the refresh token, logging the user out.
   * @param {string} userId - User ID
   */
  async logout(userId) {
    await userRepository.updateRefreshToken(userId, null);
    return true;
  }
}

export default new AuthService();
