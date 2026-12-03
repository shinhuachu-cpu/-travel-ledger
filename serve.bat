@echo off
cd /d "%~dp0"
start "" http://localhost:8080
py serve.py 8080 2>nul || python serve.py 8080
