# Security Specification — KhataFlow Cloud Accounting

## 1. Data Invariants
1. **Identity & Email Verification**: Every read and write on business data requires an authenticated user with `request.auth.token.email_verified == true`.
2. **Company Membership Boundary**: Every company subcollection (`/ledgers`, `/stockGroups`, `/stockItems`, `/vouchers`, `/quotations`) is accessible ONLY to verified users who have a `/companies/{companyId}/members/{uid}` record or are the company's `ownerUid`.
3. **RBAC Role Separation**:
   - **Owner**: Full CRUD on company settings, staff invites/members, masters (ledgers, stock groups, stock items), vouchers, and quotations, including permanent deletions.
   - **Staff / Operator**: Can read company data, create Sales/Purchase/Receipt/Payment vouchers and Quotations, update Quotation status (including atomic `Converted` transition), and adjust live `currentStock` / `currentBalance` strictly via allowed balance/stock fields. Staff CANNOT delete any permanent records, alter company settings, or manage staff invites/members.
4. **Terminal Quotation Lock**: Once a quotation reaches `status == 'Converted'`, it cannot be re-converted or mutated by staff (only an Owner may alter or delete).
5. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must match `request.time`, and `createdAt` + `createdByUid` / `ownerUid` are immutable after creation.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unverified Email Spoof**: Write to `/companies/{cid}/vouchers/{vid}` when `request.auth.token.email_verified == false`. -> Expected: `PERMISSION_DENIED`.
2. **Cross-Tenant Read**: User B lists `/companies/{cidA}/ledgers` where User B is not in `/companies/{cidA}/members`. -> Expected: `PERMISSION_DENIED`.
3. **Self-Assigned Owner Escalation**: Staff user creates or updates `/companies/{cid}/members/{staffUid}` setting `role: 'owner'` without a valid `staffInvites` doc. -> Expected: `PERMISSION_DENIED`.
4. **Shadow Field Injection**: Create a ledger with extra ghost key `isVerified: true` or `adminOverride: true`. -> Expected: `PERMISSION_DENIED`.
5. **Staff Deleting Voucher**: Staff user attempts `delete` on `/companies/{cid}/vouchers/{vid}`. -> Expected: `PERMISSION_DENIED`.
6. **Staff Altering Company Settings**: Staff user updates `/companies/{cid}` trying to change `name` or `ownerUid`. -> Expected: `PERMISSION_DENIED`.
7. **ID Poisoning**: Create a stock item with a 300-character document ID containing `$` or `/`. -> Expected: `PERMISSION_DENIED`.
8. **Timestamp Backdating**: Create a voucher with client-forged `createdAt` != `request.time`. -> Expected: `PERMISSION_DENIED`.
9. **Immutable Owner Tampering**: Update a company doc trying to change `ownerUid` or `createdAt`. -> Expected: `PERMISSION_DENIED`.
10. **PII Listing**: Authenticated user attempts `list` on `/users`. -> Expected: `PERMISSION_DENIED`.
11. **Quotation Post-Conversion Replay**: Staff attempts to update a `Converted` quotation back to `Draft`. -> Expected: `PERMISSION_DENIED`.
12. **Unbounded Array / Payload DoS**: Create a voucher with > 200 line items or a 5,000-character `narration`. -> Expected: `PERMISSION_DENIED`.
