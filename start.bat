@echo off
chcp 65001 >nul
title 🐾 Фурри Хоррор — Сервер

echo ============================================
echo   🐾 СЕССИЯ: ФУРРИ ХОРРОР
echo ============================================
echo.

where node >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo ❌ Node.js не найден!
    echo Скачай с https://nodejs.org/
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo ⚠️  node_modules не найден, запускаю установку...
    call npm install
    if %ERRORLEVEL% NEQ 0 (
        echo ❌ Ошибка установки!
        pause
        exit /b 1
    )
    echo.
)

echo 🚀 Запускаю сервер...
echo.
echo.
echo =======================================
echo 🐾 СЕССИЯ: ФУРРИ ХОРРОР (v1.0.2)
echo =======================================
echo.
echo.
echo Нажми Ctrl+C чтобы остановить сервер
echo.

node server.js

echo.
echo Сервер остановлен.
pause