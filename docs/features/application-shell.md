# Application shell

See [Administrative UI conventions](ui-conventions.md) for form, sheet, table and pagination patterns.

Dashboard (`/dashboard`), User Management (`/users`) and [Work Order Templates](work-order-templates.md) (`/templates`) share the protected layout. Template creation and details pages include a breadcrumb back to the directory. The root URL remains a protected entry point and redirects signed-in users to Dashboard. Normal sign-in goes directly to Dashboard.

All three roles can open Dashboard. User Management and Work Order Templates check administrator access on the server. Visitors without a session go to sign-in, and restricted sessions continue to password setup. Sign-out returns to sign-in.

The collapsed desktop sidebar keeps its 64 px width. Navigation buttons use 44 px square targets, centered 20 px icons and the same 6 px vertical gap as the expanded menu. The logo, account avatar and sign-out action share the same center line. Labels remain accessible through accessible names and tooltips. The mobile drawer retains the expanded navigation.
