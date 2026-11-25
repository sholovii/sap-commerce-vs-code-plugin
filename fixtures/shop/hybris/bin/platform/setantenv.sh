# Synthetic fixture for vscode-hybris tests. Not an SAP file.
# Puts the fake ant first on the PATH, like the real setantenv.sh puts the bundled ant there.
export PATH="$PWD/apache-ant/bin:$PATH"
