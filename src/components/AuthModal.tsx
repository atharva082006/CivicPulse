import React, { useEffect, useState } from 'react';
import { ApiError, loginUser, registerUser } from '../api/client.js';
import type { User, UserRole } from '../types.ts';
import { Button, Input, Modal, Select } from './ui/index.ts';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (token: string, user: User) => void;
  initialMode?: 'login' | 'register';
  defaultRole?: UserRole;
}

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
  const [role, setRole] = useState<UserRole>(defaultRole);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setRole(defaultRole);
      setError(null);
    }
  }, [isOpen, initialMode, defaultRole]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res =
        mode === 'register'
          ? await registerUser({ name, email, password, role })
          : await loginUser({ email, password });
      onSuccess(res.token, res.user);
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
          minLength={6}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Minimum 6 characters"
        />

        {mode === 'register' && (
          <Select
            id="auth-role"
            label="Account Role"
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            hint="Officer and Admin roles unlock department dispatch, status updates, and SLA analytics."
          >
            <option value="citizen">Citizen</option>
            <option value="officer">Municipal Officer</option>
            <option value="admin">System Admin</option>
          </Select>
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
