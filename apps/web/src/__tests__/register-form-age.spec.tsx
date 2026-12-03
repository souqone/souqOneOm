import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import RegisterForm from '../app/[locale]/register/register-form';
import { apiRequest } from '../lib/auth';

vi.mock('../providers/auth-provider', () => ({
  useAuth: () => ({ login: vi.fn().mockResolvedValue(undefined) }),
}));

vi.mock('../providers/auth-modal-provider', () => ({
  useAuthModal: () => ({ switchView: vi.fn() }),
}));

vi.mock('../components/google-sign-in', () => ({
  GoogleSignInButton: () => <div data-testid="google-btn" />,
}));

vi.mock('../components/legal/LegalSheet', () => ({
  LegalSheet: () => null,
}));

vi.mock('../components/ui/custom-select', () => ({
  CustomSelect: () => <div data-testid="custom-select" />,
}));

describe('D-B38 Part B: RegisterForm 18+ age confirmation checkbox & real apiRequest code propagation', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  function fillRequiredFields() {
    const inputs = screen.getAllByRole('textbox');
    fireEvent.change(inputs[0], { target: { value: 'testuser18' } });
    fireEvent.change(inputs[1], { target: { value: 'user18@example.test' } });
    const passwordInput = document.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(passwordInput, { target: { value: 'Password123' } });
  }

  it('real apiRequest preserves status and code from 400 AGE_CONFIRMATION_REQUIRED response body', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          statusCode: 400,
          code: 'AGE_CONFIRMATION_REQUIRED',
          message: 'raw server message',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    let caught: (Error & { status?: number; code?: string }) | undefined;
    try {
      await apiRequest('/auth/signup', { method: 'POST', body: JSON.stringify({}) });
    } catch (err) {
      caught = err as Error & { status?: number; code?: string };
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught?.status).toBe(400);
    expect(caught?.code).toBe('AGE_CONFIRMATION_REQUIRED');
  });

  it('keeps submit disabled until BOTH terms and 18+ age checkboxes are checked', () => {
    render(<RegisterForm />);
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(2);
    const termsCheckbox = checkboxes[0];
    const ageCheckbox = screen.getByTestId('register-age-checkbox');
    const submitBtn = screen.getByRole('button', { name: /إنشاء حساب مجاني|Create Free Account/i });

    expect(submitBtn).toBeDisabled();

    fireEvent.click(termsCheckbox);
    expect(submitBtn).toBeDisabled();

    fireEvent.click(termsCheckbox);
    fireEvent.click(ageCheckbox);
    expect(submitBtn).toBeDisabled();

    fireEvent.click(termsCheckbox);
    expect(submitBtn).not.toBeDisabled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends acceptTerms:true and ageConfirmed:true through real apiRequest to /auth/signup', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ accessToken: 'tok-1', refreshToken: 'ref-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(<RegisterForm />);
    fillRequiredFields();

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    fireEvent.click(screen.getByTestId('register-age-checkbox'));

    const submitBtn = screen.getByRole('button', { name: /إنشاء حساب مجاني|Create Free Account/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/v1/auth/signup');
    const parsedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(parsedBody.acceptTerms).toBe(true);
    expect(parsedBody.ageConfirmed).toBe(true);
  });

  it('handles 400 AGE_CONFIRMATION_REQUIRED and TERMS_REQUIRED through the real apiRequest + fetch path', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          statusCode: 400,
          code: 'AGE_CONFIRMATION_REQUIRED',
          message: 'raw-unmapped-server-text',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<RegisterForm />);
    fillRequiredFields();

    const checkboxes = screen.getAllByRole('checkbox');
    fireEvent.click(checkboxes[0]);
    fireEvent.click(screen.getByTestId('register-age-checkbox'));

    const submitBtn = screen.getByRole('button', { name: /إنشاء حساب مجاني|Create Free Account/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/يجب تأكيد أن عمرك 18 سنة أو أكثر|confirm that you are 18/i),
      ).toBeInTheDocument();
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          statusCode: 400,
          code: 'TERMS_REQUIRED',
          message: 'raw-unmapped-terms-text',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/يجب الموافقة على الشروط والأحكام|agree to the Terms/i),
      ).toBeInTheDocument();
    });
  });
});
