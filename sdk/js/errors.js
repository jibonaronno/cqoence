// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

// Error codes of sdk/include/cq_err.h, as seen by JavaScript and by ST
// programs (the ERR output of the SDK's function blocks). Keep both files
// equal: sdk/js/test checks them against each other.

module.exports = {
  OK: 0,
  EINVAL: 1,
  ENOTSUP: 2,
  EIO: 3,
  EBUSY: 4,
  ETIMEOUT: 5,
  ENOENT: 6,
  ENOSPC: 7,
  ENOMEM: 8,
  ERANGE: 9,
  EAGAIN: 10,
  ENOTCONN: 11,
  ECONNREFUSED: 12,
  EBUSOFF: 13,
  EPROTO: 14
};
