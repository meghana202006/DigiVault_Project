import { useState, useEffect, useCallback } from 'react';
import axiosInstance from '../../utils/axiosInstance';

const useUser = () => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);

    const refetch = useCallback(async () => {
        try {
            const res = await axiosInstance.get('/users/getCurrentUser');
            setUser(res.data);
            return res.data;
        } catch (err) {
            console.error('Error fetching user:', err);
            setUser(null);
            throw err;
        }
    }, []);

    useEffect(() => {
        let isMounted = true;

        const fetchUser = async () => {
            try {
                const res = await axiosInstance.get('/users/getCurrentUser');

                if (isMounted) {
                    setUser(res.data);
                    setLoading(false);
                }
            } catch (err) {
                console.error('Error fetching user:', err);
                if (isMounted) {
                    setUser(null);
                    setLoading(false);
                }
            }
        };

        fetchUser();

        return () => {
            isMounted = false;
        };
    }, []);

    return { user, loading, refetch };
};

export default useUser;