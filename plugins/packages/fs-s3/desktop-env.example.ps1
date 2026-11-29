# Copy to a private directory. Set the S3 keys in this shell or your secret injector.
# $env:DSH_FILES_S3_ACCESS_KEY_ID = '<access key ID>'
# $env:DSH_FILES_S3_SECRET_ACCESS_KEY = '<secret access key>'
# $env:DSH_FILES_S3_SESSION_TOKEN = '<temporary credential session token>'

# Uncomment and provide a bucket which already exists.
# $env:DSH_FILES_BACKEND = 's3'
# $env:DSH_FILES_S3_BUCKET = 'dsh-files'

# MinIO or other S3-compatible server only. Leave unset for AWS S3.
# $env:DSH_FILES_S3_ENDPOINT = 'http://127.0.0.1:9000'
# $env:DSH_FILES_S3_FORCE_PATH_STYLE = 'true'

# $env:DSH_FILES_S3_REGION = 'us-east-1'
# $env:DSH_FILES_S3_PREFIX = 'dsh'
# $env:DSH_FILES_S3_NAMESPACE = 'desktop'
# $env:DSH_FILES_S3_WORKSPACE_ROOT = 'D:\DSH-Workspaces\desktop-s3'
# $env:DSH_FILES_S3_WORKSPACE_ID = 'workspace'
# $env:DSH_FILES_S3_SYNC_INTERVAL_MS = '2000'
# $env:DSH_FILES_S3_MAX_SYNC_FILE_BYTES = '268435456'
# $env:DSH_FILES_S3_MAX_SYNC_ENTRIES = '10000'
