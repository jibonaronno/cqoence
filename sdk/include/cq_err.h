// SPDX-FileCopyrightText: 2026 The CQOENCE Authors
// SPDX-License-Identifier: Apache-2.0

/*
 * cq_err.h: error codes of the CQOENCE SDK.
 *
 * Every function of cq_port.h and cq_os.h returns a cq_err_t. The same numbers
 * reach the ST program through the ERR output of the peripheral function
 * blocks (ERR : UINT), so they are part of the ABI: never renumber a code,
 * only add new ones at the end.
 *
 * The storage functions (cq_port_fs_*) are reported to JavaScript with the
 * string names of platform/STORAGE.md ("ENOENT", "ENOSPC", "EINVAL", "EIO");
 * cq_err_name() gives that name.
 */

#pragma once

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    CQ_OK           = 0,  /* success */
    CQ_EINVAL       = 1,  /* bad argument: unknown channel, length out of range, bad name */
    CQ_ENOTSUP      = 2,  /* not supported by this port or board (see cq_port_caps) */
    CQ_EIO          = 3,  /* hardware or driver error */
    CQ_EBUSY        = 4,  /* the resource is in use; try again later */
    CQ_ETIMEOUT     = 5,  /* an operation did not finish in time */
    CQ_ENOENT       = 6,  /* no such file or entry */
    CQ_ENOSPC       = 7,  /* storage or NVRAM full */
    CQ_ENOMEM       = 8,  /* out of memory */
    CQ_ERANGE       = 9,  /* value outside the channel's range */
    CQ_EAGAIN       = 10, /* nothing available now (non-blocking read, full queue) */
    CQ_ENOTCONN     = 11, /* socket not connected, or the peer closed it */
    CQ_ECONNREFUSED = 12, /* connection refused or unreachable */
    CQ_EBUSOFF      = 13, /* CAN controller is bus-off */
    CQ_EPROTO       = 14  /* malformed or unexpected data from the other side */
} cq_err_t;

/* "OK", "EINVAL", ... ; "EUNKNOWN" for a value not listed above. */
const char *cq_err_name(cq_err_t err);

#ifdef __cplusplus
}
#endif
