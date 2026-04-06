import axiosInstance from './axiosInstance';

export async function passkeyRegisterOptions() {
  const { data } = await axiosInstance.post('/users/passkey/register-options');
  return data;
}

export async function passkeyRegisterVerify(registrationResponseJSON) {
  const { data } = await axiosInstance.post(
    '/users/passkey/register-verify',
    registrationResponseJSON
  );
  return data;
}

export async function passkeyAuthenticationOptions() {
  const { data } = await axiosInstance.post('/users/passkey/authentication-options');
  return data;
}

/**
 * @param {object} payload - { webauthn, username?, profilePreferences?, passwordChange? }
 */
export async function updateProfileWithPasskey(payload) {
  const { data } = await axiosInstance.patch('/users/profile', payload);
  return data;
}
