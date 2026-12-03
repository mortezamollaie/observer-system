import { createContext, useContext, useEffect, useMemo, useState } from 'react'

const LanguageContext = createContext(null)

const fa = {
  'Dashboard': 'داشبورد', 'Servers': 'سرورها', 'Commands': 'دستورها', 'Server tools': 'ابزارهای سرور', 'SSH terminal': 'ترمینال SSH', 'Access groups': 'گروه‌های دسترسی', 'Backups': 'نسخه‌های پشتیبان', 'Projects': 'پروژه‌ها', 'Buckets': 'باکت‌ها', 'S3 Accounts': 'حساب‌های S3', 'Users': 'کاربران', 'Global': 'سراسری', 'Workspace': 'فضای کاری', 'Backup': 'پشتیبان‌گیری',
  'Sign in': 'ورود', 'Sign in to Observer': 'ورود به Observer', 'Sign in…': 'در حال ورود…', 'Signing in…': 'در حال ورود…', 'Sign out': 'خروج', 'Signed in': 'واردشده', 'Email address': 'نشانی ایمیل', 'Password': 'گذرواژه', 'Full name': 'نام کامل', 'Observer': 'Observer', 'OBSERVER ACCESS': 'دسترسی به Observer', 'UNIFIED OBSERVABILITY': 'پایش یکپارچه', 'One view for the systems that matter.': 'نمایی یکپارچه از سامانه‌های مهم شما.', 'One shared account for every monitoring module in your workspace.': 'یک حساب مشترک برای همهٔ بخش‌های پایش در فضای کاری شما.', 'Start with backups today, then bring servers, websites, and the rest of your infrastructure into one workspace.': 'از پشتیبان‌گیری شروع کنید و سرورها، وب‌سایت‌ها و بقیهٔ زیرساخت را به همین فضای کاری بیاورید.', 'Protected, centralized access.': 'دسترسی متمرکز و امن.', 'Checking API availability…': 'در حال بررسی دسترسی API…', 'API is available': 'API در دسترس است', 'API is unavailable': 'API در دسترس نیست',
  'Infrastructure at a glance': 'نمای کلی زیرساخت', 'A combined summary of server availability and backup health.': 'خلاصه‌ای از دسترس‌پذیری سرورها و وضعیت پشتیبان‌ها.', 'Infrastructure summary': 'خلاصهٔ زیرساخت', 'Refresh': 'نوسازی', 'Refreshing…': 'در حال نوسازی…', 'Backups': 'نسخه‌های پشتیبان', 'Healthy projects': 'پروژه‌های سالم', 'Within backup-age policy': 'در محدودهٔ سیاست تازگی پشتیبان', 'Tracked objects': 'اشیای ثبت‌شده', 'Across configured buckets': 'در باکت‌های پیکربندی‌شده', 'Protected storage': 'فضای ذخیره‌سازی محافظت‌شده', 'Total stored size': 'حجم کل ذخیره‌شده', 'Projects': 'پروژه‌ها', 'Configured for backup tracking': 'پیکربندی‌شده برای پایش پشتیبان', 'Servers': 'سرورها', 'Registered': 'ثبت‌شده', 'Active and inactive inventory': 'فهرست فعال و غیرفعال', 'Active': 'فعال', 'Included in scheduled checks': 'مشمول بررسی‌های زمان‌بندی‌شده', 'SSH reachable': 'دسترسی SSH برقرار', 'Recent successful checks': 'بررسی‌های موفق اخیر', 'SSH keys ready': 'کلیدهای SSH آماده', 'Credentials configured': 'اعتبارنامه‌ها پیکربندی شده',
  'Server status': 'وضعیت سرورها', 'Latest SSH check and connection health.': 'آخرین بررسی SSH و سلامت اتصال.', 'Manage servers →': 'مدیریت سرورها ←', 'Manage servers': 'مدیریت سرورها', 'Server': 'سرور', 'Address': 'نشانی', 'Environment': 'محیط', 'Last SSH check': 'آخرین بررسی SSH', 'Status': 'وضعیت', 'Loading server status…': 'در حال بارگذاری وضعیت سرورها…', 'No servers have been registered yet.': 'هنوز سروری ثبت نشده است.', 'Backup health': 'وضعیت پشتیبان', 'Latest backup and inventory health for each project.': 'آخرین نسخهٔ پشتیبان و وضعیت فهرست هر پروژه.', 'View backups →': 'مشاهدهٔ پشتیبان‌ها ←', 'Project': 'پروژه', 'Latest backup': 'آخرین پشتیبان', 'Last sync': 'آخرین همگام‌سازی', 'Objects': 'اشیا', 'Storage': 'فضای ذخیره‌سازی', 'Loading backup health…': 'در حال بارگذاری وضعیت پشتیبان…', 'No backup projects have been configured yet.': 'هنوز پروژه‌ای برای پشتیبان‌گیری پیکربندی نشده است.', 'Never synced': 'همگام‌سازی نشده',
  'Backup landscape': 'نمای کلی پشتیبان‌ها', 'Live metadata from your configured projects and storage buckets.': 'فرادادهٔ زندهٔ پروژه‌ها و باکت‌های ذخیره‌سازی شما.', 'View backups': 'مشاهدهٔ پشتیبان‌ها', 'Tracked backups': 'پشتیبان‌های ثبت‌شده', 'Objects discovered in buckets': 'اشیای شناسایی‌شده در باکت‌ها', 'Across all project buckets': 'در باکت‌های همهٔ پروژه‌ها', 'Projects configured': 'پروژه‌های پیکربندی‌شده', 'Ready for bucket assignment': 'آمادهٔ تخصیص باکت', 'Project backup health': 'سلامت پشتیبان پروژه‌ها', 'Latest object, sync time, and total inventory per project.': 'آخرین شیء، زمان همگام‌سازی و کل فهرست هر پروژه.', 'Refresh →': 'نوسازی ←', 'Loading backup inventory…': 'در حال بارگذاری فهرست پشتیبان…', 'No backup objects found. Choose a bucket and run a sync.': 'شیء پشتیبانی پیدا نشد. یک باکت انتخاب و همگام‌سازی را اجرا کنید.', 'No backup yet': 'هنوز پشتیبانی ثبت نشده', 'Not checked yet': 'هنوز بررسی نشده',
  'Users': 'کاربران', 'Global users': 'کاربران سراسری', 'User management': 'مدیریت کاربران', 'Create a shared sign-in account and set its active status.': 'یک حساب ورود مشترک بسازید و وضعیت فعال بودن آن را تعیین کنید.', 'Add a global user': 'افزودن کاربر سراسری', 'Create user': 'ایجاد کاربر', 'Generate password': 'ساخت گذرواژه', 'Generate': 'ساخت', 'Allow this user to sign in to Observer.': 'اجازهٔ ورود این کاربر به Observer.', 'Administrator': 'مدیر', 'Administrator command access.': 'دسترسی مدیریتی به دستورها.', 'Can manage users, storage credentials, and delete backups.': 'مدیریت کاربران و اعتبارنامه‌های ذخیره‌سازی و حذف پشتیبان‌ها.', 'Active account': 'حساب فعال', 'Keep this account available for its configured buckets.': 'این حساب را برای باکت‌های پیکربندی‌شده در دسترس نگه دارید.', 'Loading user accounts…': 'در حال بارگذاری حساب‌های کاربری…', 'No users have been created yet.': 'هنوز کاربری ایجاد نشده است.', 'Add': 'افزودن', 'Edit': 'ویرایش', 'Cancel': 'لغو', 'Save': 'ذخیره', 'Saving…': 'در حال ذخیره…', 'Create': 'ایجاد',
  'Projects': 'پروژه‌ها', 'Project name': 'نام پروژه', 'Project title': 'عنوان پروژه', 'What is this project used for': 'این پروژه برای چه کاری است', 'What does this project contain?': 'این پروژه شامل چیست؟', 'Purpose or operational notes': 'هدف یا یادداشت‌های عملیاتی', 'Create project': 'ایجاد پروژه', 'Create the first project': 'ایجاد اولین پروژه', 'New project': 'پروژهٔ جدید', 'Edit project': 'ویرایش پروژه', 'Edit policy': 'ویرایش سیاست', 'Edit backup policy': 'ویرایش سیاست پشتیبان', 'Max backup age': 'حداکثر عمر پشتیبان', 'Marked stale after this long without a new backup.': 'اگر در این مدت پشتیبان جدیدی ایجاد نشود، کهنه محسوب می‌شود.', 'Retention': 'مدت نگهداری', 'days, optional': 'روز، اختیاری', 'Keep forever': 'نگهداری دائمی', 'Leave empty to keep backups indefinitely. Expired backups are deleted from S3 permanently on the next sync.': 'برای نگهداری نامحدود خالی بگذارید. پشتیبان‌های منقضی‌شده در همگام‌سازی بعدی برای همیشه از S3 حذف می‌شوند.', 'Archive project': 'بایگانی پروژه', 'Archived': 'بایگانی‌شده',
  'Bucket': 'باکت', 'Buckets': 'باکت‌ها', 'Bucket name': 'نام باکت', 'Add a bucket': 'افزودن باکت', 'Save bucket': 'ذخیرهٔ باکت', 'Select a bucket': 'انتخاب باکت', 'Defined buckets': 'باکت‌های تعریف‌شده', 'No buckets have been defined yet.': 'هنوز باکتی تعریف نشده است.', 'Assign one dedicated bucket and its connection settings to each project.': 'برای هر پروژه یک باکت اختصاصی و تنظیمات اتصال آن را تعیین کنید.', 'Assign to a project': 'تخصیص به پروژه', 'Every project already has a bucket, or create a project first.': 'همهٔ پروژه‌ها باکت دارند؛ یا ابتدا یک پروژه ایجاد کنید.', 'Must exactly match the bucket name in your storage provider.': 'باید دقیقاً با نام باکت در ارائه‌دهندهٔ ذخیره‌سازی مطابقت داشته باشد.', 'Connection settings belong to this bucket, not the S3 account.': 'تنظیمات اتصال متعلق به این باکت است، نه حساب S3.', 'BUCKET CONNECTION': 'اتصال باکت', 'Enable only when this bucket’s provider requires bucket paths.': 'فقط وقتی فعال کنید که ارائه‌دهندهٔ این باکت به مسیر باکت نیاز دارد.', 'Only use this when backups are stored under a path in the bucket.': 'فقط وقتی استفاده کنید که پشتیبان‌ها در مسیری داخل باکت ذخیره شده‌اند.', 'Use path-style requests': 'استفاده از درخواست‌های مسیرمحور',
  'S3 account': 'حساب S3', 'S3 accounts': 'حساب‌های S3', 'Add S3 account': 'افزودن حساب S3', 'Save S3 account': 'ذخیرهٔ حساب S3', 'Create and activate an S3 account first.': 'ابتدا یک حساب S3 ایجاد و فعال کنید.', 'No S3 accounts have been configured yet.': 'هنوز حساب S3 پیکربندی نشده است.', 'Store provider credentials once; each bucket owns its endpoint and connection settings.': 'اعتبارنامهٔ ارائه‌دهنده را یک‌بار ذخیره کنید؛ هر باکت نشانی و تنظیمات اتصال خودش را دارد.', 'These accounts are shared across every Observer module.': 'این حساب‌ها بین همهٔ بخش‌های Observer مشترک هستند.', 'Account name': 'نام حساب', 'Provider': 'ارائه‌دهنده', 'Endpoint URL': 'نشانی Endpoint', 'Region': 'منطقه', 'Access key ID': 'شناسهٔ کلید دسترسی', 'Your access key ID': 'شناسهٔ کلید دسترسی شما', 'Secret access key': 'کلید محرمانهٔ دسترسی', 'Your secret access key': 'کلید محرمانهٔ دسترسی شما', 'Credentials are encrypted before storage and reused by its buckets.': 'اعتبارنامه‌ها پیش از ذخیره رمزگذاری می‌شوند و با باکت‌های آن استفاده می‌شوند.', 'Encrypted before storage and never returned to the browser.': 'پیش از ذخیره رمزگذاری می‌شود و هرگز به مرورگر بازگردانده نمی‌شود.', 'Credentials securely configured': 'اعتبارنامه‌ها با امنیت پیکربندی شده‌اند', 'Configured accounts': 'حساب‌های پیکربندی‌شده',
  'Register a host and store SSH access securely.': 'یک میزبان ثبت و دسترسی SSH آن را امن ذخیره کنید.', 'Add a server': 'افزودن سرور', 'Register a server before configuring server tools.': 'پیش از پیکربندی ابزارهای سرور، یک سرور ثبت کنید.', 'Server landscape': 'نمای کلی سرورها', 'Server inventory': 'فهرست سرورها', 'Manage hosts, ownership, and SSH monitoring settings.': 'میزبان‌ها، مالکیت و تنظیمات پایش SSH را مدیریت کنید.', 'Search servers by name, address, owner, or tag': 'جست‌وجوی سرورها بر اساس نام، نشانی، مالک یا برچسب', 'Name, address, owner, tag…': 'نام، نشانی، مالک، برچسب…', 'Hostname or IP': 'نام میزبان یا IP', 'Hostname or IP address': 'نام میزبان یا نشانی IP', 'Owner or team': 'مالک یا تیم', 'Tags': 'برچسب‌ها', 'All environments': 'همهٔ محیط‌ها', 'All statuses': 'همهٔ وضعیت‌ها', 'Show archived': 'نمایش بایگانی‌شده‌ها', 'Clear filters': 'پاک‌کردن فیلترها', 'No servers match these filters.': 'هیچ سروری با این فیلترها پیدا نشد.', 'Server name': 'نام سرور', 'SSH username': 'نام کاربری SSH', 'SSH port': 'درگاه SSH', 'SSH private key': 'کلید خصوصی SSH', 'SSH and resource interval': 'بازهٔ بررسی SSH و منابع', 'Collects CPU, memory, root disk, and load on each check. Default: 5 minutes.': 'در هر بررسی، پردازنده، حافظه، دیسک ریشه و بار سیستم جمع‌آوری می‌شوند. مقدار پیش‌فرض: ۵ دقیقه.', 'Connection metadata only; private keys are never shown.': 'فقط فرادادهٔ اتصال؛ کلیدهای خصوصی هرگز نمایش داده نمی‌شوند.', 'Changing the address clears the pinned SSH host key. Verify the new host key on the next connection.': 'با تغییر نشانی، کلید میزبان SSH ثبت‌شده پاک می‌شود. در اتصال بعدی کلید جدید میزبان را بررسی کنید.', 'Configure SSH': 'پیکربندی SSH', 'Archive server': 'بایگانی سرور', 'Restore': 'بازیابی', 'Details': 'جزئیات',
  'Server groups': 'گروه‌های سرور', 'Control which teams can see and operate each set of servers.': 'تعیین کنید کدام تیم‌ها هر گروه از سرورها را ببینند و مدیریت کنند.', 'Create a server group': 'ایجاد گروه سرور', 'Edit server group': 'ویرایش گروه سرور', 'Group name': 'نام گروه', 'Description': 'توضیحات', 'Shared SSH username': 'نام کاربری مشترک SSH', 'Shared SSH port': 'درگاه مشترک SSH', 'Shared private key': 'کلید خصوصی مشترک', 'Shared SSH credentials override per-server keys when configured.': 'در صورت پیکربندی، اعتبارنامهٔ مشترک SSH جایگزین کلیدهای جداگانهٔ سرورها می‌شود.', 'Stored encrypted; group credentials override this key when configured.': 'رمزگذاری‌شده ذخیره می‌شود؛ در صورت پیکربندی، اعتبارنامهٔ گروه جایگزین این کلید می‌شود.', 'Encrypted before storage and never returned to the browser.': 'پیش از ذخیره رمزگذاری می‌شود و به مرورگر بازگردانده نمی‌شود.', 'Create a group and assign servers and users to it.': 'گروهی بسازید و سرورها و کاربران را به آن اختصاص دهید.', 'Access groups': 'گروه‌های دسترسی', 'Loading server groups…': 'در حال بارگذاری گروه‌های سرور…', 'Shared SSH: ': 'SSH مشترک: ', 'Uses per-server SSH credentials': 'استفاده از اعتبارنامهٔ جداگانهٔ هر سرور', 'Choose a user': 'انتخاب کاربر', 'Viewer': 'بیننده', 'Operator': 'اپراتور', 'Maintainer': 'نگه‌دارنده', 'Read server status and history': 'مشاهدهٔ وضعیت و تاریخچهٔ سرور', 'Run saved command projects': 'اجرای پروژه‌های دستور ذخیره‌شده', 'Use terminal, logs, and service operations': 'استفاده از ترمینال، گزارش‌ها و عملیات سرویس',
  'Commands': 'دستورها', 'Command center': 'مرکز دستورها', 'Command projects': 'پروژه‌های دستور', 'Run saved server tasks over SSH, inspect their output, and keep an execution history.': 'اجرای وظایف ذخیره‌شدهٔ سرور از طریق SSH، بررسی خروجی و نگهداری تاریخچهٔ اجرا.', 'Choose the SSH host and absolute working directory for this command group.': 'میزبان SSH و مسیر مطلق کاری این گروه دستور را انتخاب کنید.', 'Working directory': 'پوشهٔ کاری', 'Shell command': 'دستور خط فرمان', 'Command name': 'نام دستور', 'What this command does': 'این دستور چه کاری انجام می‌دهد', 'Timeout in seconds': 'مهلت اجرا به ثانیه', 'Add command': 'افزودن دستور', 'Save command': 'ذخیرهٔ دستور', 'Run': 'اجرا', 'Run this command': 'اجرای این دستور', 'Remove command': 'حذف دستور', 'Move up': 'انتقال به بالا', 'Move down': 'انتقال به پایین', 'Execution history': 'تاریخچهٔ اجرا', 'No command projects yet': 'هنوز پروژهٔ دستوری وجود ندارد', 'This project has no commands yet. Add a named command below to start its sequence.': 'این پروژه هنوز دستوری ندارد. برای شروع، یک دستور نام‌گذاری‌شده در پایین اضافه کنید.', 'Commands are run from this absolute Linux path.': 'دستورها از این مسیر مطلق لینوکس اجرا می‌شوند.', 'Commands run sequentially from the project working directory.': 'دستورها به‌ترتیب از پوشهٔ کاری پروژه اجرا می‌شوند.', 'Command output is retained for review.': 'خروجی دستور برای بررسی نگهداری می‌شود.', 'Activate this server before running its commands.': 'پیش از اجرای دستورها، این سرور را فعال کنید.', 'Configure an SSH private key before running commands.': 'پیش از اجرای دستورها، یک کلید خصوصی SSH پیکربندی کنید.', 'This server already has an active terminal session.': 'این سرور هم‌اکنون نشست ترمینال فعالی دارد.',
  'Server tools': 'ابزارهای سرور', 'Configure alerts and service checks, inspect logs, and run audited operations.': 'هشدارها و بررسی سرویس‌ها را پیکربندی کنید، گزارش‌ها را ببینید و عملیات ثبت‌شده را اجرا کنید.', 'Service and port checks': 'بررسی سرویس و درگاه', 'Scheduled TCP, HTTP, and HTTPS checks target this server.': 'بررسی‌های زمان‌بندی‌شدهٔ TCP، HTTP و HTTPS برای این سرور اجرا می‌شوند.', 'Add a service check': 'افزودن بررسی سرویس', 'Add check': 'افزودن بررسی', 'Check type': 'نوع بررسی', 'Check interval · minutes': 'بازهٔ بررسی · دقیقه', 'Expected HTTP status': 'وضعیت موردانتظار HTTP', 'Check now': 'بررسی اکنون', 'No service checks configured yet.': 'هنوز بررسی سرویسی پیکربندی نشده است.', 'Alert policy': 'سیاست هشدار', 'Notify after repeated SSH failures, recovery, or sustained resource pressure.': 'پس از خطاهای پیاپی SSH، بازیابی یا فشار مداوم منابع اطلاع‌رسانی شود.', 'Failures before alert': 'تعداد خطا پیش از هشدار', 'Metric samples before alert': 'نمونه‌های معیار پیش از هشدار', 'Channel name': 'نام کانال', 'Webhook endpoint': 'نشانی وب‌هوک', 'Quiet hours start': 'آغاز ساعت سکوت', 'Quiet hours end': 'پایان ساعت سکوت', 'Quiet-hours timezone': 'منطقهٔ زمانی ساعت سکوت', 'Notify when service recovers': 'اطلاع‌رسانی هنگام بازیابی سرویس', 'Send one resolved notification when an active alert clears.': 'پس از رفع هشدار فعال، یک پیام رفع‌شدن ارسال شود.', 'Save alert policy': 'ذخیرهٔ سیاست هشدار', 'Maintenance windows': 'بازه‌های تعمیر و نگهداری', 'Mute server alerts for a planned, one-off window.': 'هشدارهای سرور را در بازهٔ برنامه‌ریزی‌شدهٔ یک‌باره بی‌صدا کنید.', 'Starts': 'شروع', 'Ends': 'پایان', 'Planned deployment': 'استقرار برنامه‌ریزی‌شده', 'Add window': 'افزودن بازه', 'Service logs and operations': 'گزارش‌ها و عملیات سرویس', 'Read systemd logs or run the allowlisted service actions. Every action is audited.': 'گزارش‌های systemd را بخوانید یا عملیات مجاز سرویس را اجرا کنید. همهٔ عملیات ثبت می‌شوند.', 'Read service logs': 'خواندن گزارش سرویس', 'Last lines': 'تعداد سطرهای آخر', 'Load logs': 'بارگذاری گزارش‌ها', 'Approved service operation': 'عملیات مجاز سرویس', 'Run action': 'اجرای عملیات', 'Operations and terminal history': 'تاریخچهٔ عملیات و ترمینال', 'A bounded, metadata-only record of privileged server sessions.': 'سوابق محدود و صرفاً فراداده‌ای نشست‌های ویژهٔ سرور.', 'recent events': 'رویداد اخیر',
  'Interactive SSH terminal': 'ترمینال تعاملی SSH', 'Open an audited interactive shell using the selected server or group credential.': 'با اعتبارنامهٔ سرور یا گروه انتخاب‌شده، یک پوستهٔ تعاملی ثبت‌شده باز کنید.', 'Privileged interactive access.': 'دسترسی تعاملی ویژه.', 'Terminal sessions require the group Maintainer role, are limited to 30 minutes, and record the user, server, source address, and session outcome. Terminal contents are not stored because they may contain secrets.': 'نشست ترمینال به نقش نگه‌دارندهٔ گروه نیاز دارد، حداکثر ۳۰ دقیقه است و کاربر، سرور، نشانی مبدأ و نتیجهٔ نشست را ثبت می‌کند. محتوای ترمینال ممکن است شامل اطلاعات محرمانه باشد و ذخیره نمی‌شود.', 'Choose a server': 'انتخاب سرور', 'Connect': 'اتصال', 'Connecting…': 'در حال اتصال…', 'Disconnect': 'قطع اتصال', 'connected': 'متصل', 'disconnected': 'قطع‌شده', 'connecting': 'در حال اتصال', 'Use Ctrl+C to interrupt the current process. Close the session when you finish.': 'برای متوقف‌کردن فرایند جاری Ctrl+C را بزنید. پس از پایان، نشست را ببندید.',
  'Search': 'جست‌وجو', 'Refresh accounts': 'نوسازی حساب‌ها', 'Refresh buckets': 'نوسازی باکت‌ها', 'Refresh projects': 'نوسازی پروژه‌ها', 'Refresh servers': 'نوسازی سرورها', 'Refresh users': 'نوسازی کاربران', 'Close': 'بستن', 'Cancel edit': 'لغو ویرایش', 'Close project form': 'بستن فرم پروژه', 'Close server details': 'بستن جزئیات سرور', 'Close SSH key guide': 'بستن راهنمای کلید SSH', 'Confirm change': 'تأیید تغییر', 'CONFIRM CHANGE': 'تأیید تغییر', 'Failed': 'ناموفق', 'Healthy': 'سالم', 'healthy': 'سالم', 'stale': 'کهنه', 'missing': 'مفقود', 'success': 'موفق', 'failure': 'خطا', 'No environment': 'بدون محیط', 'No team owner': 'بدون مالک تیم', 'Optional': 'اختیاری', 'On': 'روشن', 'Off': 'خاموش', 'All projects': 'همهٔ پروژه‌ها', 'No projects have been configured yet.': 'هنوز پروژه‌ای پیکربندی نشده است.', 'No projects have been registered yet.': 'هنوز پروژه‌ای ثبت نشده است.', 'Loading projects…': 'در حال بارگذاری پروژه‌ها…', 'Loading buckets…': 'در حال بارگذاری باکت‌ها…', 'Loading storage accounts…': 'در حال بارگذاری حساب‌های ذخیره‌سازی…', 'Loading server inventory…': 'در حال بارگذاری فهرست سرورها…', 'Loading connection history…': 'در حال بارگذاری تاریخچهٔ اتصال…', 'Loading resource samples…': 'در حال بارگذاری نمونه‌های منابع…', 'Loading terminal…': 'در حال بارگذاری ترمینال…', 'Loading projects': 'در حال بارگذاری پروژه‌ها', 'Monitoring': 'پایش', 'Reachable': 'در دسترس', 'Outage windows': 'بازه‌های قطعی', 'Resource monitoring': 'پایش منابع', 'Resource chart time range': 'بازهٔ زمانی نمودار منابع', 'History time range': 'بازهٔ زمانی تاریخچه', 'Recent checks': 'بررسی‌های اخیر', 'No check': 'بدون بررسی', 'No checks in this period. Results will appear after the next scheduled or manual SSH check.': 'در این بازه بررسی‌ای وجود ندارد. نتایج پس از بررسی زمان‌بندی‌شده یا دستی بعدی SSH نمایش داده می‌شوند.', 'No samples in this period. Resource collection starts on the next scheduled SSH check; use “Check now” to collect immediately.': 'در این بازه نمونه‌ای وجود ندارد. جمع‌آوری منابع از بررسی زمان‌بندی‌شدهٔ بعدی SSH آغاز می‌شود؛ برای جمع‌آوری فوری «بررسی اکنون» را بزنید.', 'No outage intervals were detected in the recorded checks.': 'در بررسی‌های ثبت‌شده بازهٔ قطعی شناسایی نشد.', 'Average SSH latency': 'میانگین تأخیر SSH', 'Average SSH latency over time': 'تغییرات میانگین تأخیر SSH', 'Latency data is not available for these checks.': 'دادهٔ تأخیر برای این بررسی‌ها موجود نیست.', 'SSH availability history': 'تاریخچهٔ دسترس‌پذیری SSH', 'Last backup': 'آخرین پشتیبان', 'Last check': 'آخرین بررسی', 'Last modified': 'آخرین تغییر', 'Last sync': 'آخرین همگام‌سازی', 'Owner': 'مالک', 'Name': 'نام', 'Description': 'توضیحات', 'Path': 'مسیر', 'Prefix': 'پیشوند', 'Port': 'درگاه', 'Size': 'اندازه', 'State': 'وضعیت', 'Platform': 'سکو', 'Purpose or operational notes': 'هدف یا یادداشت‌های عملیاتی', 'Select a project': 'انتخاب پروژه', 'Select an active S3 account': 'انتخاب حساب فعال S3', 'Provider endpoint or this bucket’s virtual-host URL.': 'نشانی ارائه‌دهنده یا نشانی مجازی میزبان این باکت.', 'Only use this when backups are stored under a path in the bucket.': 'فقط وقتی استفاده کنید که پشتیبان‌ها در مسیری داخل باکت ذخیره شده‌اند.', 'Download backup': 'دریافت پشتیبان', 'Delete backup': 'حذف پشتیبان', 'Sync object metadata, download a backup, or permanently delete it from S3.': 'همگام‌سازی فرادادهٔ اشیا، دریافت پشتیبان یا حذف همیشگی آن از S3.', 'Older backups are permanently deleted on sync.': 'پشتیبان‌های قدیمی هنگام همگام‌سازی برای همیشه حذف می‌شوند.', 'No previous runs for this project.': 'اجرای قبلی برای این پروژه وجود ندارد.', 'No backup objects found. Choose a bucket and run a sync.': 'شیء پشتیبانی پیدا نشد. یک باکت انتخاب و همگام‌سازی را اجرا کنید.', 'Register the applications and services whose backups will be monitored.': 'برنامه‌ها و سرویس‌هایی را ثبت کنید که پشتیبانشان پایش خواهد شد.', 'A live view of registered hosts and their SSH connection readiness.': 'نمای زندهٔ میزبان‌های ثبت‌شده و آمادگی اتصال SSH آن‌ها.',
}

Object.assign(fa, {
  'Action': 'عملیات', 'Active connection': 'اتصال فعال', 'Active monitoring target': 'هدف پایش فعال', 'Active servers': 'سرورهای فعال', 'Add a project': 'افزودن پروژه', 'Add the public key to the server': 'افزودن کلید عمومی به سرور', 'Archive': 'بایگانی', 'Assign': 'تخصیص', 'At least 8 characters': 'حداقل ۸ نویسه', 'BACKUP INVENTORY': 'فهرست پشتیبان‌ها', 'Backup object': 'شیء پشتیبان', 'BACKUP POLICY': 'سیاست پشتیبان', 'Backups can be associated with it later.': 'بعداً می‌توانید پشتیبان‌ها را به آن مرتبط کنید.', 'Check results': 'نتایج بررسی', 'Check success rate': 'نرخ موفقیت بررسی', 'Checks recorded': 'بررسی‌های ثبت‌شده', 'Clear server search': 'پاک‌کردن جست‌وجوی سرور', 'comma-separated': 'جداشده با ویرگول',
  'Commands run with the configured SSH account and can change the server. Review the selected host, directory, and command sequence before running. Saved commands and bounded output are retained for 180 days; keep long-lived secrets out of command text.': 'دستورها با حساب SSH پیکربندی‌شده اجرا می‌شوند و می‌توانند سرور را تغییر دهند. پیش از اجرا، میزبان، پوشه و ترتیب دستورها را بررسی کنید. دستورهای ذخیره‌شده و خروجی محدود تا ۱۸۰ روز نگهداری می‌شوند؛ اطلاعات محرمانهٔ ماندگار را در متن دستورها قرار ندهید.',
  'CPU threshold · %': 'آستانهٔ پردازنده · ٪', 'Disk threshold · %': 'آستانهٔ دیسک · ٪', 'Create a key pair on your computer, install the public key on the server, then paste the private key into Observer.': 'روی رایانهٔ خود یک جفت کلید بسازید، کلید عمومی را روی سرور نصب کنید و سپس کلید خصوصی را در Observer قرار دهید.', 'Create an SSH key': 'ساخت کلید SSH', 'Each check is one sample; this is an estimate, not continuous uptime.': 'هر بررسی یک نمونه است؛ این عدد تخمینی است و زمان کارکرد پیوسته نیست.', 'Each check stores CPU, memory, disk, load, and network rates.': 'هر بررسی پردازنده، حافظه، دیسک، بار و نرخ شبکه را ذخیره می‌کند.', 'Edit command': 'ویرایش دستور', 'Edit connection': 'ویرایش اتصال', 'Edit details': 'ویرایش جزئیات', 'file is the public key; do not paste it here or share your private key.': 'فایل، کلید عمومی است؛ آن را اینجا نچسبانید و کلید خصوصی را به‌اشتراک نگذارید.', 'For a non-default SSH port, add': 'برای درگاه SSH غیرپیش‌فرض، این مورد را اضافه کنید:', 'Generate an Ed25519 key pair': 'ساخت جفت کلید Ed25519', 'GLOBAL ACCESS': 'دسترسی سراسری', 'Got it': 'متوجه شدم', 'How to create an SSH key': 'روش ساخت کلید SSH', 'In Windows PowerShell, run:': 'در Windows PowerShell اجرا کنید:', 'In Windows PowerShell, use:': 'در Windows PowerShell استفاده کنید:', 'Keep your server secure': 'امنیت سرور را حفظ کنید', 'Memory threshold · %': 'آستانهٔ حافظه · ٪', 'Network RX · B/s': 'دریافت شبکه · بایت/ثانیه', 'Network TX · B/s': 'ارسال شبکه · بایت/ثانیه', 'New SSH private key': 'کلید خصوصی SSH جدید', 'On macOS or Linux, replace': 'در macOS یا Linux، جایگزین کنید:', 'On macOS or Linux, run:': 'در macOS یا Linux اجرا کنید:', 'Only enable when this bucket requires bucket paths.': 'فقط زمانی فعال کنید که این باکت به مسیر باکت نیاز دارد.', 'Open the file named': 'فایل با این نام را باز کنید:', 'ORGANIZATION': 'سازمان', 'OVERVIEW': 'نمای کلی', 'Paste the private key into Observer': 'کلید خصوصی را در Observer قرار دهید', 'Paste the private key to replace the stored credential': 'برای جایگزینی اعتبارنامهٔ ذخیره‌شده، کلید خصوصی را وارد کنید', 'private key': 'کلید خصوصی', 'Registered projects': 'پروژه‌های ثبت‌شده', 'Registered servers': 'سرورهای ثبت‌شده', 'Remove configured webhook': 'حذف وب‌هوک پیکربندی‌شده', 'Remove maintenance window': 'حذف بازهٔ نگهداری', 'Retrieving server command groups.': 'در حال دریافت گروه‌های دستور سرور.', 'Save server': 'ذخیرهٔ سرور', 'SERVER DETAILS': 'جزئیات سرور', 'Server group': 'گروه سرور', 'SERVERS OVERVIEW': 'نمای کلی سرورها', 'SSH CONNECTION': 'اتصال SSH', 'SSH KEY GUIDE': 'راهنمای کلید SSH', 'SSH status': 'وضعیت SSH', 'STORAGE CONNECTIONS': 'اتصال‌های ذخیره‌سازی', 'systemd unit': 'واحد systemd', 'The private key is stored encrypted by Observer. Only install its matching public key on servers you administer.': 'کلید خصوصی به‌شکل رمزگذاری‌شده در Observer ذخیره می‌شود. کلید عمومی متناظر را فقط روی سرورهایی نصب کنید که مدیریت می‌کنید.', 'URL, hostname, repository, or other identifier.': 'نشانی URL، نام میزبان، مخزن یا شناسهٔ دیگر.', "Use each server's setting": 'استفاده از تنظیمات هر سرور', 'What this project is used for': 'این پروژه برای چه کاری استفاده می‌شود', 'When asked for a passphrase, leave it empty and press Enter twice. Observer cannot unlock passphrase-protected keys.': 'اگر گذرواژهٔ کلید خواسته شد، خالی بگذارید و دوبار Enter بزنید. Observer نمی‌تواند کلیدهای محافظت‌شده با گذرواژه را باز کند.', 'with the SSH account and host:': 'با حساب و میزبان SSH:', 'No active S3 account': 'حساب فعال S3 وجود ندارد', 'Loading storage…': 'در حال بارگذاری فضای ذخیره‌سازی…', 'Loading servers…': 'در حال بارگذاری سرورها…', 'Loading…': 'در حال بارگذاری…', 'Saving': 'در حال ذخیره', 'Success': 'موفق', 'Warning': 'هشدار', 'Unknown': 'نامشخص', 'No description': 'بدون توضیحات', 'server user': 'کاربر سرور', 'server port': 'درگاه سرور', 'Never': 'هرگز', 'Production': 'محیط عملیاتی', 'Production application servers': 'سرورهای برنامهٔ عملیاتی',
})

Object.assign(fa, {
  'Run': 'اجرا', 'running': 'در حال اجرا', 'pending': 'در انتظار', 'skipped': 'ردشده', 'failed': 'ناموفق',
  'Unable to sign in. Please try again.': 'ورود انجام نشد. دوباره تلاش کنید.',
  'Your session expired. Sign in again.': 'نشست شما منقضی شده است. دوباره وارد شوید.',
  'The request could not be completed.': 'انجام درخواست ممکن نشد.',
  'Unable to load servers.': 'بارگذاری سرورها ممکن نشد.',
  'Unable to load backup summary.': 'بارگذاری خلاصهٔ پشتیبان ممکن نشد.',
  'Unable to load the workspace summary.': 'بارگذاری خلاصهٔ فضای کاری ممکن نشد.',
  'Unable to load the complete workspace summary.': 'بارگذاری کامل خلاصهٔ فضای کاری ممکن نشد.',
  'The SSH terminal could not connect. Check group access and the server key.': 'اتصال ترمینال SSH برقرار نشد. دسترسی گروه و کلید سرور را بررسی کنید.',
  'Terminal access requires the Maintainer role for this server group.': 'دسترسی به ترمینال به نقش نگه‌دارنده در این گروه سرور نیاز دارد.',
  'The terminal request origin did not match this Observer site. Reload the page and try again.': 'مبدأ درخواست ترمینال با نشانی این پنل مطابقت نداشت. صفحه را تازه‌سازی و دوباره تلاش کنید.',
  'The SSH terminal disconnected before the server was ready. Check the server credentials and try again.': 'ترمینال SSH پیش از آماده‌شدن سرور قطع شد. اعتبارنامه‌های سرور را بررسی و دوباره تلاش کنید.',
  'The SSH terminal could not connect. Check the server credentials and try again.': 'اتصال ترمینال SSH برقرار نشد. اعتبارنامه‌های سرور را بررسی و دوباره تلاش کنید.',
  'SSH terminal authentication failed. Check the server address, SSH username, private key, and pinned host key.': 'احراز هویت ترمینال SSH ناموفق بود. نشانی سرور، نام کاربری، کلید خصوصی و اثرانگشت کلید میزبان را بررسی کنید.',
  'SSH terminal authentication failed. Check the server credentials.': 'احراز هویت ترمینال SSH ناموفق بود. اعتبارنامه‌های سرور را بررسی کنید.',
  'Generated passwords stay hidden.': 'گذرواژه‌های ساخته‌شده پنهان می‌مانند.',
  'Create a project, set its server and working directory, then add the commands you want to run.': 'یک پروژه بسازید، سرور و پوشهٔ کاری را انتخاب کنید و سپس دستورهای موردنظر را بیفزایید.',
  'Failed to fetch': 'ارتباط با سرویس برقرار نشد. اتصال شبکه و دسترسی API را بررسی کنید.',
  'Create group': 'ایجاد گروه',
  'Create server group': 'ایجاد گروه سرور',
  'Operations': 'عملیات',
  'Activate': 'فعال‌سازی',
  'Deactivate': 'غیرفعال‌سازی',
  'Test SSH connection': 'تست اتصال',
  'Testing SSH…': 'در حال تست اتصال…',
  'Delete': 'حذف',
  'Admin': 'مدیر',
  '· Admin': '· مدیر',
})

Object.assign(fa, {
  'Privileged server command access.': 'دسترسی اجرای دستورهای مدیریتی سرور.',
  'Only administrators can change global monitoring and SMS settings.': 'فقط مدیران می‌توانند تنظیمات سراسری پایش و پیامک را تغییر دهند.',
  'SMS notifications · SMS.ir': 'اعلان پیامکی · SMS.ir',
  'Connect SMS.ir once here, then choose a CPU threshold and recipient for each server in Report.': 'یک‌بار SMS.ir را اینجا وصل کنید؛ سپس در گزارش برای هر سرور آستانهٔ پردازنده و گیرنده را مشخص کنید.',
  'Connect SMS.ir once here, then choose resource thresholds and a recipient for each server in Notifications.': 'یک‌بار SMS.ir را اینجا وصل کنید؛ سپس در اعلان‌ها برای هر سرور آستانهٔ منابع و گیرنده را مشخص کنید.',
  'API key saved': 'کلید API ذخیره شده است',
  'API key not configured': 'کلید API تنظیم نشده است',
  'Pattern ID not configured': 'شناسهٔ الگو تنظیم نشده است',
  'SMS.ir API key': 'کلید API سرویس SMS.ir',
  'Replace key': 'جایگزینی کلید',
  'Enter a new SMS.ir API key': 'برای جایگزینی، کلید API تازه را وارد کنید',
  'Leave blank to keep the saved key': 'برای حفظ کلید ذخیره‌شده، این بخش را خالی بگذارید',
  'Paste the API key from SMS.ir': 'کلید API را از SMS.ir وارد کنید',
  'Remove the saved API key': 'حذف کلید API ذخیره‌شده',
  'Pattern ID': 'شناسهٔ الگو',
  'The ID of your SMS.ir pattern': 'شناسهٔ الگوی ساخته‌شده در SMS.ir',
  'SMS.ir pattern field names': 'نام فیلدهای الگوی SMS.ir',
  'Define these three fields in the pattern. Observer sends the server name, the item name (CPU), and the current value.': 'این سه فیلد را در الگو بسازید. فرارو نام سرور، نام مورد (CPU) و مقدار فعلی را می‌فرستد.',
  'Server name key': 'کلید نام سرور',
  'Item name key': 'کلید نام مورد',
  'Current value key': 'کلید مقدار فعلی',
  'SMS.ir settings have been saved. Per-server CPU alerts can now use this pattern.': 'تنظیمات SMS.ir ذخیره شد. اکنون هشدار پردازندهٔ هر سرور می‌تواند از این الگو استفاده کند.',
  'SMS.ir settings have been saved. Per-server resource alerts can now use this pattern.': 'تنظیمات SMS.ir ذخیره شد. اکنون هشدار منابع هر سرور می‌تواند از این الگو استفاده کند.',
  'An alert requires five consecutive scheduled checks at or above its threshold. After sending, that metric cannot send again for 60 minutes; it rearms when usage falls below its threshold.': 'هشدار پس از پنج بررسی زمان‌بندی‌شدهٔ موفق و پیاپی در حد آستانه یا بالاتر ارسال می‌شود. پس از ارسال، همان مورد تا ۶۰ دقیقه پیامک دیگری نمی‌فرستد و پس از پایین‌آمدن مصرف از آستانه دوباره فعال می‌شود.',
  'One message per threshold crossing; it rearms after usage falls below the threshold.': 'برای هر عبور از آستانه یک پیامک ارسال می‌شود و پس از پایین‌آمدن مصرف از آستانه، هشدار دوباره فعال می‌شود.',
  'SMS Logs': 'گزارش پیامک‌ها',
  'DELIVERY HISTORY': 'سوابق ارسال',
  'SMS delivery attempts': 'تلاش‌های ارسال پیامک',
  'Alert and test requests, including the provider’s response.': 'ارسال‌های هشدار و آزمایشی به‌همراه پاسخ پنل پیامکی.',
  'Loading SMS logs…': 'در حال بارگذاری گزارش پیامک‌ها…',
  'No SMS attempts have been logged.': 'هنوز تلاشی برای ارسال پیامک ثبت نشده است.',
  'The global server check interval has been saved for all servers. It takes effect on the next worker scan.': 'فاصلهٔ بررسی سراسری برای همهٔ سرورها ذخیره شد و در نوبت بعدی worker اعمال می‌شود.',
  'Default: 1 minute. The worker polls every minute and checks all active servers at this interval. Changes apply to every server on the next worker scan.': 'مقدار پیش‌فرض یک دقیقه است. Worker هر دقیقه اجرا می‌شود و همهٔ سرورهای فعال را با همین فاصله بررسی می‌کند. تغییرات در نوبت بعدی اعمال می‌شوند.',
  'Global interval is set in Settings': 'فاصلهٔ بررسی سراسری در تنظیمات تعیین می‌شود',
  'Fetch now': 'واکشی فوری',
  'Fetching…': 'در حال واکشی…',
  'A new resource sample was collected.': 'نمونهٔ تازهٔ منابع دریافت شد.',
  'Open Servers to verify the host': 'برای تأیید میزبان، صفحهٔ سرورها را باز کنید',
  'Edit server': 'ویرایش سرور',
  'SERVER DETAILS': 'مشخصات سرور',
  'IP address': 'نشانی IP',
  'Owner or team': 'مالک یا گروه',
  'Tags': 'برچسب‌ها',
  'Separate tags with commas.': 'برچسب‌ها را با ویرگول جدا کنید.',
  'Changing the address clears the saved host fingerprint. You’ll be asked to verify the new fingerprint.': 'با تغییر نشانی، اثرانگشت میزبان پاک می‌شود و باید اثرانگشت تازه را تأیید کنید.',
  'The address changed. Verify the new host fingerprint before Observer reconnects.': 'نشانی تغییر کرد. پیش از اتصال دوبارهٔ Observer، اثرانگشت تازهٔ میزبان را تأیید کنید.',
  'Server details were updated.': 'مشخصات سرور به‌روزرسانی شد.',
  'Save changes': 'ذخیرهٔ تغییرات',
  'Global interval: ': 'فاصلهٔ سراسری: ',
  'Interval': 'فاصله',
  'Test message': 'پیامک آزمایشی',
  'Threshold · ': 'آستانه · ',
  'Threshold · cpu': 'آستانه · پردازنده',
  'Threshold · memory': 'آستانه · رم',
  'Threshold · disk': 'آستانه · دیسک',
  'Threshold · CPU': 'آستانه · پردازنده',
  'Threshold · RAM': 'آستانه · رم',
  'Threshold · Disk': 'آستانه · دیسک',
  'Accepted': 'پذیرفته‌شده',
  'Failed': 'ناموفق',
  'Current / threshold': 'مقدار فعلی / آستانه',
  'Recipient': 'گیرنده',
  'Details': 'جزئیات',
  'SMS alert for': 'هشدار پیامکی برای',
  'Send one SMS when CPU reaches the threshold. A new alert is sent after CPU falls below it and reaches it again.': 'با رسیدن پردازنده به آستانه، یک پیامک ارسال می‌شود. پس از پایین‌آمدن و رسیدن دوباره به آستانه، پیامک تازه‌ای می‌فرستیم.',
  'Enable CPU SMS alert': 'فعال‌کردن هشدار پیامکی پردازنده',
  'Recipient mobile': 'شمارهٔ همراه گیرنده',
  'Leave blank to keep the saved number': 'برای حفظ شمارهٔ ذخیره‌شده، خالی بگذارید',
  'Remove the saved recipient': 'حذف گیرندهٔ ذخیره‌شده',
  'Save SMS alert': 'ذخیرهٔ هشدار پیامکی',
  'Set the SMS.ir API key and pattern ID in Settings before enabling this alert.': 'پیش از فعال‌کردن هشدار، کلید API و شناسهٔ الگو را در تنظیمات وارد کنید.',
  'Loading SMS alert settings…': 'در حال بارگذاری تنظیمات هشدار پیامکی…',
  'SMS alert settings were saved for this server.': 'تنظیمات هشدار پیامکی این سرور ذخیره شد.',
})

Object.assign(fa, {
  'SERVER ALERTS': 'هشدارهای سرور',
  'Notifications': 'اعلان‌ها',
  'Not set': 'تنظیم نشده',
  'SMS.ir connected': 'SMS.ir متصل است',
  'SMS.ir needs setup': 'SMS.ir نیاز به تنظیم دارد',
  'Choose a server': 'انتخاب سرور',
  'No servers available': 'سروری در دسترس نیست',
  'Select notification server': 'انتخاب سرور برای اعلان',
  'Monitoring active': 'پایش فعال است',
  'Monitoring paused': 'پایش متوقف است',
  'Resource thresholds': 'آستانهٔ منابع',
  'SMS.ir sends an alert when a successful server check reports a value at or above its threshold.': 'وقتی بررسی موفق سرور مقداری برابر یا بیشتر از آستانه ثبت کند، SMS.ir هشدار می‌فرستد.',
  'Enable SMS notifications for this server': 'فعال‌کردن اعلان پیامکی این سرور',
  'Each metric alerts once per threshold crossing and rearms after it drops below the threshold.': 'برای هر منبع در هر بار عبور از آستانه یک پیامک می‌رود؛ با افت مقدار زیر آستانه، هشدار دوباره آماده می‌شود.',
  'Alert when processor usage reaches this level.': 'وقتی مصرف پردازنده به این مقدار برسد هشدار بده.',
  'Alert when memory usage reaches this level.': 'وقتی مصرف حافظه به این مقدار برسد هشدار بده.',
  'Alert when disk usage reaches this level.': 'وقتی مصرف دیسک به این مقدار برسد هشدار بده.',
  'SMS recipient mobile': 'شمارهٔ همراه گیرندهٔ پیامک',
  'Leave blank to keep the saved number': 'برای نگه‌داشتن شمارهٔ ذخیره‌شده خالی بگذارید',
  'Remove saved number': 'حذف شمارهٔ ذخیره‌شده',
  'Configure the SMS.ir API key, pattern ID, and pattern field names in Settings to send alerts.': 'برای ارسال هشدار، کلید API، شناسهٔ پترن و نام فیلدهای پترن SMS.ir را در تنظیمات وارد کنید.',
  'Open Settings': 'رفتن به تنظیمات',
  'You have view access. A server group maintainer or administrator can change these settings.': 'دسترسی شما فقط برای مشاهده است. نگه‌دارندهٔ گروه سرور یا مدیر می‌تواند این تنظیمات را تغییر دهد.',
  'Notifications enabled': 'اعلان‌ها فعال‌اند',
  'Notifications paused': 'اعلان‌ها متوقف‌اند',
  'recipient saved securely': 'شمارهٔ گیرنده با امنیت ذخیره شده',
  'Save notification settings': 'ذخیرهٔ تنظیمات اعلان',
  'Notification settings were saved for this server.': 'تنظیمات اعلان این سرور ذخیره شد.',
  'Loading this server’s settings…': 'در حال بارگذاری تنظیمات این سرور…',
  'Set at least one CPU, RAM, or disk threshold before enabling notifications.': 'پیش از فعال‌کردن اعلان، آستانهٔ CPU، RAM یا دیسک را تعیین کنید.',
  'Register a server and complete SSH setup before configuring notifications.': 'پیش از تنظیم اعلان، سروری ثبت و راه‌اندازی SSH آن را کامل کنید.',
  'Delete failed backup': 'حذف پشتیبان ناموفق',
  'Delete failed backup run?': 'اجرای ناموفق پشتیبان حذف شود؟',
  'This failed attempt will be removed from backup history.': 'این اجرای ناموفق از تاریخچهٔ پشتیبان‌ها حذف می‌شود.',
  'Failed backup removed from history.': 'پشتیبان ناموفق از تاریخچه حذف شد.',
  'Delete from S3': 'حذف از S3',
  'Delete backup from S3?': 'پشتیبان از S3 حذف شود؟',
})

const en = Object.fromEntries(Object.entries(fa).map(([english, persian]) => [persian, english]))

function translateValue(value, language) {
  // Normalize the brand first so switching languages works in both directions.
  value = value.replaceAll('فرارو', 'Observer')
  const withBrand = (text) => language === 'fa'
    ? text.replace(/\bObserver\b/g, 'فرارو')
    : text.replaceAll('فرارو', 'Observer')
  if (language === 'fa') {
    if (fa[value]) return withBrand(fa[value])
    const digits = (number) => String(number).replace(/[0-9]/g, (digit) => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)])
    const exactCount = value.match(/^(\d+) account shared across Observer$/i)
    if (exactCount) return withBrand(`${digits(exactCount[1])} حساب مشترک در Observer`)
    const inventoryCount = value.match(/^(\d+) of (\d+) servers?$/i)
    if (inventoryCount) return `${digits(inventoryCount[1])} از ${digits(inventoryCount[2])} سرور`
    const replacements = [
      [/\b(\d+) registered servers?\b/gi, (_, count) => `${digits(count)} سرور ثبت‌شده`],
      [/\b(\d+) configured buckets?\b/gi, (_, count) => `${digits(count)} باکت پیکربندی‌شده`],
      [/\b(\d+) projects? registered\b/gi, (_, count) => `${digits(count)} پروژه ثبت‌شده`],
      [/\b(\d+) servers?\b/gi, (_, count) => `${digits(count)} سرور`],
      [/\b(\d+) members?\b/gi, (_, count) => `${digits(count)} عضو`],
      [/\b(\d+) groups?\b/gi, (_, count) => `${digits(count)} گروه`],
      [/\b(\d+) accounts?\b/gi, (_, count) => `${digits(count)} حساب`],
      [/\b(\d+) buckets?\b/gi, (_, count) => `${digits(count)} باکت`],
      [/\b(\d+) projects?\b/gi, (_, count) => `${digits(count)} پروژه`],
      [/\b(\d+) commands?\b/gi, (_, count) => `${digits(count)} دستور`],
      [/\b(\d+) events?\b/gi, (_, count) => `${digits(count)} رویداد`],
      [/\b(\d+) users?\b/gi, (_, count) => `${digits(count)} کاربر`],
    ]
    return withBrand(replacements.reduce((text, [pattern, replace]) => text.replace(pattern, replace), value))
  }
  if (en[value]) return withBrand(en[value])
  const asciiDigits = (number) => String(number).replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
  const sharedAccount = value.match(/^([۰-۹0-9]+) حساب مشترک در Observer$/)
  if (sharedAccount) return withBrand(`${asciiDigits(sharedAccount[1])} account shared across Observer`)
  const inventoryCount = value.match(/^([۰-۹0-9]+) از ([۰-۹0-9]+) سرور$/)
  if (inventoryCount) return `${asciiDigits(inventoryCount[1])} of ${asciiDigits(inventoryCount[2])} servers`
  const quantity = (count, singular) => {
    const asciiCount = asciiDigits(count)
    return `${asciiCount} ${singular}${asciiCount === '1' ? '' : 's'}`
  }
  const replacements = [
    [/([۰-۹0-9]+) سرور ثبت‌شده/g, (_, count) => quantity(count, 'registered server')],
    [/([۰-۹0-9]+) باکت پیکربندی‌شده/g, (_, count) => quantity(count, 'configured bucket')],
    [/([۰-۹0-9]+) پروژه ثبت‌شده/g, (_, count) => `${asciiDigits(count)} ${asciiDigits(count) === '1' ? 'project' : 'projects'} registered`],
    [/([۰-۹0-9]+) سرور/g, (_, count) => quantity(count, 'server')],
    [/([۰-۹0-9]+) عضو/g, (_, count) => quantity(count, 'member')],
    [/([۰-۹0-9]+) گروه/g, (_, count) => quantity(count, 'group')],
    [/([۰-۹0-9]+) حساب/g, (_, count) => quantity(count, 'account')],
    [/([۰-۹0-9]+) باکت/g, (_, count) => quantity(count, 'bucket')],
    [/([۰-۹0-9]+) پروژه/g, (_, count) => quantity(count, 'project')],
    [/([۰-۹0-9]+) دستور/g, (_, count) => quantity(count, 'command')],
    [/([۰-۹0-9]+) رویداد/g, (_, count) => quantity(count, 'event')],
    [/([۰-۹0-9]+) کاربر/g, (_, count) => quantity(count, 'user')],
  ]
  return withBrand(replacements.reduce((text, [pattern, replace]) => text.replace(pattern, replace), value))
}

const textAttributes = ['placeholder', 'aria-label', 'title']
Object.assign(fa, {
  'Deactivate deployment?': 'غیرفعال‌سازی استقرار؟',
  'Archive deployment?': 'بایگانی استقرار؟',
  'New deliveries will stop until activated again.': 'ارسال‌های جدید تا فعال‌سازی دوباره متوقف می‌شوند.',
  'This deployment will be removed from the list. Delivery history will be retained.': 'این استقرار از فهرست حذف می‌شود و تاریخچهٔ ارسال‌ها باقی می‌ماند.',
  'Archive deployment': 'بایگانی استقرار',
  'Containers': 'کانتینرها',
  'Container logs': 'لاگ کانتینر',
  'Back to containers': 'بازگشت به کانتینرها',
  'Logs': 'لاگ‌ها',
  'View live container logs': 'مشاهدهٔ زندهٔ لاگ کانتینر',
  'Container logs require the Maintainer role': 'لاگ کانتینر به نقش نگه‌دارنده نیاز دارد',
  'CONTAINER LOGS': 'لاگ کانتینر',
  'Live output': 'خروجی زنده',
  'Last 200 lines and new logs': '۲۰۰ خط آخر و لاگ‌های جدید',
  'Connecting': 'در حال اتصال',
  'Connected': 'متصل',
  'Disconnected': 'قطع‌شده',
  'Reconnect': 'اتصال دوباره',
  'Loading container': 'در حال بارگذاری کانتینر',
  'Loading container…': 'در حال بارگذاری کانتینر…',
  'Connecting to Docker logs…': 'در حال اتصال به لاگ‌های Docker…',
  'Waiting for container output…': 'در انتظار خروجی کانتینر…',
  'No container log output.': 'خروجی لاگی از کانتینر دریافت نشد.',
  'Container details could not be loaded': 'بارگذاری جزئیات کانتینر ممکن نشد',
  'Viewing container logs requires the Maintainer role for this server group.': 'مشاهدهٔ لاگ کانتینر به نقش نگه‌دارنده در این گروه سرور نیاز دارد.',
  'This container is no longer in the latest server inventory.': 'این کانتینر دیگر در آخرین فهرست سرور نیست.',
  'The live log connection could not be opened. Check the server SSH and Docker access.': 'اتصال زندهٔ لاگ برقرار نشد. دسترسی SSH و Docker سرور را بررسی کنید.',
  'The live log connection closed unexpectedly. Try reconnecting.': 'اتصال زندهٔ لاگ ناگهانی قطع شد. دوباره متصل شوید.',
  'The SSH log connection was lost.': 'اتصال SSH برای لاگ‌ها قطع شد.',
  'Docker could not read this container\'s logs.': 'Docker نتوانست لاگ‌های این کانتینر را بخواند.',
  'Log stream closed after 30 minutes.': 'جریان لاگ پس از ۳۰ دقیقه بسته شد.',
  "Could not open this container's live logs. Check SSH, Docker access, and the server host key.": 'بازکردن لاگ زندهٔ این کانتینر ممکن نشد. دسترسی SSH و Docker و کلید میزبان را بررسی کنید.',
})

Object.assign(en, {
  'غیرفعال‌سازی استقرار؟': 'Deactivate deployment?',
  'بایگانی استقرار؟': 'Archive deployment?',
  'ارسال‌های جدید تا فعال‌سازی دوباره متوقف می‌شوند.': 'New deliveries will stop until activated again.',
  'این استقرار از فهرست حذف می‌شود و تاریخچهٔ ارسال‌ها باقی می‌ماند.': 'This deployment will be removed from the list. Delivery history will be retained.',
  'بایگانی استقرار': 'Archive deployment',
  'غیرفعال‌سازی': 'Deactivate',
  'فعال‌سازی': 'Activate',
})

Object.assign(fa, {
  'Cancelled': 'لغو شد',
  'Stopping this run': 'در حال توقف این اجرا',
  'Stop': 'توقف',
  'Stop this run': 'توقف این اجرا',
  'Stopping…': 'در حال توقف…',
  'stopping': 'در حال توقف',
  'cancelled': 'لغوشده',
  'Stop requested.': 'درخواست توقف ثبت شد.',
  'Queued run cancelled.': 'اجرای در صف لغو شد.',
  'Command stopped by a user.': 'دستور به‌درخواست کاربر متوقف شد.',
  'Skipped because the command run was stopped.': 'به‌دلیل توقف اجرا، این مرحله رد شد.',
  'Skipped because the command run was stopped before it started.': 'اجرا پیش از شروع لغو شد و این مرحله رد شد.',
  'This command run has already finished': 'این اجرای دستور پیش‌تر پایان یافته است.',
})

Object.assign(en, {
  'لغو شد': 'Cancelled',
  'در حال توقف این اجرا': 'Stopping this run',
  'توقف': 'Stop',
  'توقف این اجرا': 'Stop this run',
  'در حال توقف…': 'Stopping…',
  'در حال توقف': 'stopping',
  'لغوشده': 'cancelled',
  'درخواست توقف ثبت شد.': 'Stop requested.',
  'اجرای در صف لغو شد.': 'Queued run cancelled.',
  'دستور به‌درخواست کاربر متوقف شد.': 'Command stopped by a user.',
  'به‌دلیل توقف اجرا، این مرحله رد شد.': 'Skipped because the command run was stopped.',
  'اجرا پیش از شروع لغو شد و این مرحله رد شد.': 'Skipped because the command run was stopped before it started.',
  'این اجرای دستور پیش‌تر پایان یافته است.': 'This command run has already finished',
})

function translateTextNode(node, language) {
  const parent = node.parentElement
  if (!parent || parent.closest('script,style,code,pre,.xterm,.terminal-screen,[data-no-translate]')) return
  const current = node.nodeValue
  const clean = current.trim()
  const translated = translateValue(clean, language)
  if (translated !== clean) node.nodeValue = current.replace(clean, translated)
}

function translateAttributes(element, language) {
  for (const attribute of textAttributes) {
    const current = element.getAttribute?.(attribute)
    if (!current) continue
    const translated = translateValue(current, language)
    if (translated !== current) element.setAttribute(attribute, translated)
  }
}

function translateTree(root, language) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) translateTextNode(node, language)
  const elements = root.querySelectorAll ? [root, ...root.querySelectorAll('*')] : []
  for (const element of elements) translateAttributes(element, language)
}

export function LanguageProvider({ children }) {
  const [language, setLanguageState] = useState(() => window.localStorage.getItem('observer-language') === 'fa' ? 'fa' : 'en')
  const setLanguage = (next) => {
    window.localStorage.setItem('observer-language', next)
    setLanguageState(next)
  }
  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = language === 'fa' ? 'rtl' : 'ltr'
    document.title = language === 'fa' ? 'پایشگر پشتیبان فرارو' : 'Backup Observer'
    translateTree(document.body, language)
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'characterData') translateTextNode(record.target, language)
        else if (record.type === 'attributes') translateAttributes(record.target, language)
        else for (const added of record.addedNodes) {
          if (added.nodeType === Node.ELEMENT_NODE) translateTree(added, language)
          else if (added.nodeType === Node.TEXT_NODE) translateTextNode(added, language)
        }
      }
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: textAttributes })
    return () => observer.disconnect()
  }, [language])
  const value = useMemo(() => ({ language, setLanguage }), [language])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage() {
  return useContext(LanguageContext)
}

export function LanguageSwitcher() {
  const { language, setLanguage } = useLanguage()
  return <button className="language-switcher" type="button" lang={language === 'fa' ? 'en' : 'fa'} aria-label={language === 'fa' ? 'Switch to English' : 'تغییر زبان به فارسی'} onClick={() => setLanguage(language === 'fa' ? 'en' : 'fa')}>{language === 'fa' ? 'EN' : 'FA'}</button>
}
