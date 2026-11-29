# Set the connection URL to use MongoDB for application data and sessions.
# Explicitly select MongoDB when multiple persistence connection URLs are set.
# $env:DSH_PERSISTENCE_BACKEND = 'mongodb'
# $env:DSH_PERSISTENCE_MONGODB_URL = 'mongodb://dsh_persistence:YOUR_PASSWORD@127.0.0.1:27017/?replicaSet=rs0&authSource=admin'
$env:DSH_PERSISTENCE_MONGODB_DATABASE = 'dsh_persistence'
$env:DSH_PERSISTENCE_MONGODB_NAMESPACE = 'desktop'

# Optional TLS certificate, connection limits and timeouts.
# $env:DSH_PERSISTENCE_MONGODB_TLS_CA_FILE = 'C:\DSH-Config\mongo-ca.pem'
# $env:DSH_PERSISTENCE_MONGODB_MAX_CONNECTIONS = '10'
# $env:DSH_PERSISTENCE_MONGODB_CONNECTION_TIMEOUT_MS = '10000'
# $env:DSH_PERSISTENCE_MONGODB_OPERATION_TIMEOUT_MS = '30000'
# $env:DSH_PERSISTENCE_MONGODB_LEASE_DURATION_MS = '120000'
