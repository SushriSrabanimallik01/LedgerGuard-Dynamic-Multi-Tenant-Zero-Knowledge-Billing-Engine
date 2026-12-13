import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 50,
  duration: '10s',
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:5000';
const JWT_TOKEN = __ENV.JWT_TOKEN || '';

export default function () {
  const randomTxnId = `txn_load_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  const url = `${BASE_URL}/api/v1/billing/payment`;
  const payload = JSON.stringify({
    amount: 100,
    transactionId: randomTxnId,
  });

  const headers = {
    'Content-Type': 'application/json',
  };

  if (JWT_TOKEN) {
    headers['Authorization'] = `Bearer ${JWT_TOKEN}`;
  }

  const res = http.post(url, payload, { headers });

  check(res, {
    'status is 200 (when authenticated)': (r) => r.status === 200,
  });

  sleep(0.1);
}
