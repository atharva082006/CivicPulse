import React, { useEffect, useState } from 'react';
import { ApiError, fetchPublicConfig, loginUser, registerUser } from '../api/client.js';
import type { User, UserRole } from '../types.ts';
import { getRoleSignupUiState } from '../utils/roleSignup.ts';
import { Button, Input, Modal, Select } from './ui/index.ts';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (
    token: string,
    user: User,
    session?: { refreshToken?: string | null; expiresAt?: number | null }
  ) => void;
  initialMode?: 'login' | 'register';
  defaultRole?: UserRole;
}

const EMAIL_CHECK = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  initialMode = 'login',
  defaultRole = 'citizen',
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [officerCode, setOfficerCode] = useState('');
  const [openRoleSignup, setOpenRoleSignup] = useState(false);
  const [role, setRole] = useState<UserRole>(
    defaultRole === 'officer' ? 'officer' : 'citizen'
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setMode(initialMode);
    setRole(defaultRole === 'officer' ? 'officer' : 'citizen');
    setOfficerCode('');
    setError(null);
    let cancelled = false;
    fetchPublicConfig()
      .then((cfg) => {
        if (!cancelled) {
          setOpenRoleSignup(cfg?.open_role_signup === true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setOpenRoleSignup(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, initialMode, defaultRole]);

  const { availableRoles, showOfficerCode } = getRoleSignupUiState(openRoleSignup, role);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!EMAIL_CHECK.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (mode === 'register') {
      const trimmedName = name.trim();
      if (trimmedName.length < 2 || trimmedName.length > 120) {
        setError('Full name must be between 2 and 120 characters.');
        return;
      }
      if (password.length < 8 || password.length > 72) {
        setError('Password must be between 8 and 72 characters.');
        return;
      }
      if (/^\d+$/.test(password)) {
        setError('Password cannot contain only digits.');
        return;
      }
      if (showOfficerCode && officerCode.trim().length === 0) {
        setError('Officer access code is required.');
        return;
      }
    } else if (password.length < 1) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      const res =
        mode === 'register'
          ? await registerUser({
              name: name.trim(),
              email: trimmedEmail,
              password,
              role,
              ...(showOfficerCode ? { officerCode } : {}),
            })
          : await loginUser({ email: trimmedEmail, password });
      if (!res.token) {
        setError('Account created. Please confirm your email address, then log in.');
        setMode('login');
        return;
      }
      onSuccess(res.token, res.user, {
        refreshToken: res.refresh_token ?? null,
        expiresAt: res.expires_at ?? null,
      });
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to complete authentication request'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={mode === 'login' ? 'Sign in to CivicPulse' : 'Create CivicPulse account'}
    >
      <div className="grid grid-cols-2 gap-1 p-1 bg-[#F5F3EC] border border-[#E5E2DC] rounded-xl mb-5">
        <button
          type="button"
          onClick={() => {
            setMode('login');
            setError(null);
          }}
          className={`py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
            mode === 'login'
              ? 'bg-white text-[#1F1E1D] border border-[#E5E2DC]'
              : 'text-[#757169] hover:text-[#1F1E1D]'
          }`}
        >
          Login
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('register');
            setError(null);
          }}
          className={`py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
            mode === 'register'
              ? 'bg-white text-[#1F1E1D] border border-[#E5E2DC]'
              : 'text-[#757169] hover:text-[#1F1E1D]'
          }`}
        >
          Register
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === 'register' && (
          <Input
            id="auth-name"
            label="Full Name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Aarti Deshpande"
          />
        )}

        <Input
          id="auth-email"
          label="Email Address"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="name@kolhapur.gov.in"
        />

        <Input
          id="auth-password"
          label="Password"
          type="password"
          required
          minLength={mode === 'register' ? 8 : 1}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter your password'}
        />

        {mode === 'register' && (
          <Select
            id="auth-role"
            label="Account Role"
            value={role}
            onChange={(e) => {
              const nextRole = e.target.value as UserRole;
              setRole(nextRole);
              if (nextRole !== 'officer') {
                setOfficerCode('');
              }
              setError(null);
            }}
            hint={
              openRoleSignup
                ? 'Officer and Admin roles unlock department dispatch, status updates, and SLA analytics.'
                : 'Officer accounts require an access code to unlock department dispatch, status updates, and SLA analytics.'
            }
          >
            {availableRoles.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
        )}

        {mode === 'register' && showOfficerCode && (
          <Input
            id="auth-officer-code"
            label="Officer access code"
            type="password"
            required
            value={officerCode}
            onChange={(e) => setOfficerCode(e.target.value)}
            placeholder="Enter officer access code"
          />
        )}

        {error && (
          <p
            role="alert"
            className="text-xs text-[#9E3524] bg-[#FCECE9] border border-[#F2CFC8] rounded-xl px-3.5 py-2.5"
          >
            {error}
          </p>
        )}

        <Button
          type="submit"
          disabled={submitting}
          className="w-full"
        >
          {submitting
            ? 'Submitting...'
            : mode === 'login'
            ? 'Login'
            : 'Create Account'}
        </Button>
      </form>
    </Modal>
  );
};
