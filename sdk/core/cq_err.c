// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

#include "cq_err.h"

const char *cq_err_name(cq_err_t err)
{
    static const char *const names[] = {
        "OK", "EINVAL", "ENOTSUP", "EIO", "EBUSY", "ETIMEOUT", "ENOENT", "ENOSPC",
        "ENOMEM", "ERANGE", "EAGAIN", "ENOTCONN", "ECONNREFUSED", "EBUSOFF", "EPROTO"
    };
    unsigned i = (unsigned)err;
    return i < sizeof(names) / sizeof(names[0]) ? names[i] : "EUNKNOWN";
}
