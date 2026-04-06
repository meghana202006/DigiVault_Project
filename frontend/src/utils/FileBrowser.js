import React, { useEffect, useState } from 'react';
import axiosInstance from './axiosInstance';

const FileBrowser = () => {
    const [files, setFiles] = useState([]);
    const [error, setError] = useState(null);

    // Fetch files via axiosInstance so 401 triggers token refresh and retry
    const fetchFiles = async () => {
        setError(null);
        try {
            const response = await axiosInstance.get('/files/dashboard');
            const data = response.data;
            // Dashboard returns { files: [...] }; support raw array for backwards compatibility
            const list = Array.isArray(data?.files) ? data.files : (Array.isArray(data) ? data : []);
            setFiles(list);
        } catch (err) {
            setError(err?.response?.data?.message || err?.message || 'Failed to load files.');
        }
    };

    useEffect(() => {
        fetchFiles(); // Initial fetch on page load

        // Connect to WebSocket (using 'ws' for localhost)
        const socket = new WebSocket('ws://localhost:3000');

        socket.onmessage = (event) => {
            const data = JSON.parse(event.data);
            if (data.type === 'REFRESH_FILES') {
                console.log("Data changed in Redis, re-fetching...");
                fetchFiles(); // TRIGGER RE-FETCH
            }
        };

        return () => socket.close(); // Cleanup on close
    }, []);

    return (
        <div>
            {error && <div className="text-red-500 text-sm mb-2">{error}</div>}
            {files.map(file => (
                <div key={file.id || file._id}>{file.name}</div>
            ))}
        </div>
    );
};